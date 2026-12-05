import http from 'node:http';
import { project, network } from '../bind-loopback.mjs';
import { execFileSync } from 'node:child_process';

function docker(method, path, body) {
  return new Promise((resolve, reject) => {
    const request = http.request({ socketPath: '/var/run/docker.sock', path, method,
      headers: body ? { 'content-type': 'application/json' } : {} }, response => {
      let text = '';
      response.setEncoding('utf8').on('data', chunk => { text += chunk; }).on('end', () => {
        if (response.statusCode >= 400) reject(new Error(`Docker ${method} ${path} failed with HTTP ${response.statusCode}`));
        else resolve(text ? JSON.parse(text) : null);
      });
    });
    request.on('error', reject);
    request.end(body ? JSON.stringify(body) : undefined);
  });
}
export async function configurePreviewAuth() {
  const name = `supabase_auth_${project}`;
  const [old] = JSON.parse(execFileSync('docker', ['inspect', name]));
  if (old.HostConfig.NetworkMode !== network) throw new Error('Unexpected Docker network');
  const config = old.Config;
  if (config.Healthcheck?.Test?.[1]?.includes('wget -Y off')) return;
  const internalHosts = ['kong', 'inbucket', 'db'].map(service => `supabase_${service}_${project}`);
  config.Env = config.Env.map(value => /^no_proxy=/i.test(value)
    ? value + ',' + internalHosts.join(',') : value);
  config.Healthcheck.Test = ['CMD-SHELL', 'wget -Y off --no-verbose --tries=1 --spider http://127.0.0.1:9999/health'];
  await docker('POST', '/containers/' + old.Id + '/stop?t=5');
  await docker('POST', '/containers/' + old.Id + '/rename?name=' + name + '-original');
  try {
    const replacement = await docker('POST', '/containers/create?name=' + name, {
      ...config, HostConfig: old.HostConfig,
      NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: [name] } } }
    });
    try {
      await docker('POST', '/containers/' + replacement.Id + '/start');
    } catch (error) {
      await docker('DELETE', '/containers/' + replacement.Id);
      throw error;
    }
  } catch (error) {
    await docker('POST', '/containers/' + old.Id + '/rename?name=' + name);
    await docker('POST', '/containers/' + old.Id + '/start');
    throw error;
  }
  await docker('DELETE', '/containers/' + old.Id);
}
