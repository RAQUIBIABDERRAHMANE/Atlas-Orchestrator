import { tr } from '@atlas/shared';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Database } from './database.js';
import { Live } from './live.js';

/** News that Atlas writes in the chat by itself, without a model. */
@Injectable()
export class Updates {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Live) private readonly pages: Live,
  ) {}

  /** Once per event, in the conversation the owner used last. */
  say(projectId: string, event: string, content: string) {
    if (this.db.sql.prepare('SELECT 1 FROM chat_updates WHERE event = ?').get(event)) return;
    this.db.transaction(() => {
      const now = new Date().toISOString();
      let id = this.db.sql.prepare('SELECT id FROM conversations WHERE project_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1').get(projectId)?.id as string | undefined;
      if (!id) this.db.sql.prepare('INSERT INTO conversations VALUES (?, ?, ?, ?, ?)').run((id = randomUUID()), projectId, tr('Suivi du projet'), now, now);
      const { lastInsertRowid } = this.db.sql.prepare("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, 'atlas', ?, ?)").run(id, content, now);
      this.db.sql.prepare('INSERT INTO chat_updates VALUES (?, ?, ?)').run(event, lastInsertRowid, now);
      this.db.sql.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, id);
    });
    this.pages.changed();
  }
}
