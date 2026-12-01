export function assertWriteTestAuthorization() {
  const expectedHost = process.env.ISE_WRITE_TEST_HOST;
  const actualHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname;
  if (!process.argv.includes("--allow-test-writes") || !expectedHost || expectedHost !== actualHost) {
    throw new Error("Live write verification is disabled. Use a disposable UAT project and explicitly supply --allow-test-writes plus ISE_WRITE_TEST_HOST matching its Supabase hostname. Never run this against production.");
  }
}
