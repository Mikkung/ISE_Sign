import assert from "node:assert/strict";
import http from "node:http";

export const project = "ise-portable-uat";
export const network = `${project}-loopback`;
export const dockerSocket = process.platform === "win32" ? "\\\\.\\pipe\\docker_engine" : "/var/run/docker.sock";
const published = [["db", "5432/tcp", "57322"], ["kong", "8000/tcp", "57321"], ["inbucket", "8025/tcp", "57324"]];
function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : undefined;
    const req = http.request({ socketPath: dockerSocket, method, path,
      headers: payload ? { "content-type": "application/json", "content-length": payload.length } : undefined }, (res) => {
      const chunks = [];
      res.on("data", (part) => chunks.push(part));
      res.on("end", () => {
        if (res.statusCode >= 400) return reject(new Error(`Docker ${method} ${path.split("?")[0]}: ${res.statusCode}`));
        const value = Buffer.concat(chunks).toString();
        resolve(value ? JSON.parse(value) : undefined);
      });
    });
    req.on("error", reject);
    req.end(payload);
  });
}

export async function checkLoopback() {
  for (const [service, internal, external] of published) {
    const c = await request("GET", `/containers/supabase_${service}_${project}/json`);
    const bindings = c.NetworkSettings.Ports[internal];
    assert(c.State.Running && c.HostConfig.NetworkMode === network && bindings?.length === 1 &&
      bindings[0].HostIp === "127.0.0.1" && bindings[0].HostPort === external,
    `Expected ${service} on loopback only; run npm run uat:up`);
  }
}

// Docker Desktop can ignore a bridge's default host binding. Recreate only the
// named test containers with explicit loopback publishing and their same mounts.
export async function bindLoopback() {
 for (const [service, internal, external] of published) {
  const name = `supabase_${service}_${project}`;
  const previous = await request("GET", `/containers/${name}/json`);
  assert.equal(previous.Name, `/${name}`);
  assert.equal(previous.HostConfig.NetworkMode, network);
  assert.equal(previous.HostConfig.PortBindings[internal][0].HostPort, external);
  const bindings = previous.NetworkSettings.Ports[internal];
  if (bindings?.length === 1 && bindings[0].HostIp === "127.0.0.1") continue;
  const host = previous.HostConfig;
  host.PortBindings = { [internal]: [{ HostIp: "127.0.0.1", HostPort: external }] };
  for (const volume of previous.Mounts.filter((mount) => mount.Type === "volume")) {
    const explicit = (host.Binds ?? []).some((bind) => bind.includes(`:${volume.Destination}`)) ||
      (host.Mounts ?? []).some((mount) => mount.Target === volume.Destination);
    if (!explicit) (host.Binds ??= []).push(`${volume.Name}:${volume.Destination}`);
  }
  const backup = `${name}-unbound`;
  const image = service === "kong" ? `${project}-kong:local` : null;
  if (image) {
    // CLI writes gateway config into the container layer, not just its mounts.
    await request("POST", `/commit?container=${previous.Id}&repo=${project}-kong&tag=local`);
  }
  await request("POST", `/containers/${previous.Id}/stop?t=20`);
  await request("POST", `/containers/${previous.Id}/rename?name=${backup}`);
  // Keep the original stopped until the local-only replacement is verified.
  const replacement = await request("POST", `/containers/create?name=${name}`, { ...previous.Config, ...(image ? { Image: image } : {}),
    HostConfig: host, NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: [name] } } } });
  await request("POST", `/containers/${replacement.Id}/start`);
  const current = await request("GET", `/containers/${replacement.Id}/json`);
  assert(current.NetworkSettings.Ports[internal].every((binding) => binding.HostIp === "127.0.0.1"));
  await request("DELETE", `/containers/${previous.Id}`);
  if (image) await request("DELETE", `/images/${image}?force=true`);
  console.log(`Loopback-only: ${name}`);
 }
}
