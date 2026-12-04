// Prefer Playwright Chromium. Workstations can opt into installed Chrome.
export function browserLaunchOptions() {
  const executablePath = process.env.ISE_BROWSER_EXECUTABLE;
  const channel = process.env.ISE_BROWSER_CHANNEL;
  return { headless: true, ...(executablePath ? { executablePath } : channel ? { channel } : {}) };
}
