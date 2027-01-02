import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { connect, isIP } from 'node:net'
import { createServer } from 'node:tls'
import { pathToFileURL } from 'node:url'

export function guestService(config, runtime) {
  if (runtime.schemaVersion !== 2 || runtime.authMode !== 'production' || runtime.tenancyMode !== 'shared' ||
      runtime.sharedPageView === false || runtime.admissionHold || !runtime.machineId || runtime.machineId !== config.machineId ||
      !runtime.workspaceId || runtime.workspaceId !== config.workspaceId ||
      !/^[a-zA-Z0-9_-]{8,64}$/.test(config.generation) || !/^[a-f0-9]{64}$/.test(config.host) ||
      !Number.isInteger(runtime.runtimePort) || runtime.runtimePort < 1 || runtime.runtimePort > 65535 ||
      !runtime.brokerSocketPath?.startsWith('/')) throw new Error('Invalid shared guest binding')
  const binding = createHash('sha256').update(JSON.stringify([runtime.machineId, runtime.workspaceId, config.generation])).digest('hex')
  const targets = new Map([
    [`abp-runtime-${binding}`, { host: '127.0.0.1', port: runtime.runtimePort }],
    [`abp-broker-${binding}`, { path: runtime.brokerSocketPath }],
  ])
  const service = createServer({ key: config.key, cert: config.cert, ca: config.ca, requestCert: true,
    rejectUnauthorized: true, minVersion: 'TLSv1.3', handshakeTimeout: 5000, ALPNProtocols: [...targets.keys()] }, peer => {
    const target = targets.get(peer.alpnProtocol)
    const raw = peer.getPeerCertificate()?.raw
    if (!target || !peer.authorized || !raw || createHash('sha256').update(raw).digest('hex') !== config.host) {
      peer.destroy()
      return
    }
    const upstream = connect(target)
    const close = () => { peer.destroy(); upstream.destroy() }
    peer.once('error', close).once('close', close).setTimeout(90000, close)
    upstream.once('error', close).once('close', close)
    peer.pipe(upstream).pipe(peer)
  })
  service.maxConnections = 128
  return service
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = name => JSON.parse(readFileSync(`/etc/abp/${name}.json`, 'utf8'))
  const config = read('shared-guest')
  if (process.platform !== 'linux' || !isIP(config.address) || ['0.0.0.0', '::'].includes(config.address) ||
      !Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) throw new Error('Private guest listener required')
  guestService(config, read('runtime')).listen(config.port, config.address)
}
