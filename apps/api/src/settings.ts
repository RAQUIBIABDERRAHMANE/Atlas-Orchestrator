import { Body, ConflictException, Controller, Get, Inject, Injectable, Patch } from '@nestjs/common';
import { DEFAULT_SETTINGS, firstLanguage, setLanguage, type SettingsDocument, settingsSchema, tr, updateSettingsSchema } from '@atlas/shared';
import type { z } from 'zod';
import { Audit, changes } from './audit.js';
import { Database } from './database.js';
import { ZodPipe } from './http.js';

@Injectable()
export class SettingsService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
  ) {
    setLanguage(this.get().values.language);
  }

  get(): SettingsDocument {
    const row = this.db.sql.prepare('SELECT * FROM settings WHERE id = 1').get();
    const usual = { ...DEFAULT_SETTINGS, language: firstLanguage() };
    if (!row) return { values: usual, version: 1, updatedAt: null };
    // Defaults first: a setting added by a later release has no stored value yet.
    const values = settingsSchema.parse({ ...usual, ...JSON.parse(row.values as string) });
    return { values, version: row.version as number, updatedAt: row.updated_at as string };
  }

  update({ version, ...patch }: z.output<typeof updateSettingsSchema>): SettingsDocument {
    const saved = this.db.transaction(() => {
      const current = this.get();
      if (current.version !== version) throw new ConflictException(tr('Les réglages ont été modifiés entre-temps. Recharge la page pour voir la dernière version.'));
      const next = { ...current.values, ...patch };
      const diff = changes(current.values, next);
      if (!diff) return current;
      const now = new Date().toISOString();
      this.db.sql
        .prepare('INSERT INTO settings (id, "values", version, updated_at) VALUES (1, ?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET "values" = ?1, version = ?2, updated_at = ?3')
        .run(JSON.stringify(next), version + 1, now);
      this.audit.record({ action: 'settings.updated', objectType: 'settings', objectId: 'global', objectLabel: tr('Réglages'), projectId: null, ...diff }, now);
      return this.get();
    });
    setLanguage(saved.values.language);
    return saved;
  }
}

@Controller('api/settings')
export class SettingsController {
  constructor(@Inject(SettingsService) private readonly settings: SettingsService) {}
  @Get()
  get() {
    return this.settings.get();
  }
  @Patch()
  update(@Body(new ZodPipe(updateSettingsSchema)) body: z.output<typeof updateSettingsSchema>) {
    return this.settings.update(body);
  }
}
