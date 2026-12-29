// The site starts once the API answers: before that, open Atlas tabs fill the terminal with connection errors.
const url = `http://127.0.0.1:${process.env.ATLAS_API_PORT ?? 4610}/api/health`;
const deadline = Date.now() + 120_000;
const answers = () => fetch(url, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
console.log('Waiting for the Atlas API...');
while (!(await answers())) {
  if (Date.now() > deadline) {
    // The page itself then says that the API does not answer.
    console.log('The API does not answer yet. Read the [api] lines above.');
    break;
  }
  await new Promise((r) => setTimeout(r, 300));
}
