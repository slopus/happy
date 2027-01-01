// Run as the dedicated macOS user. Print a proposed assignment only. Installation belongs to the administrator.
import { userInfo } from 'node:os'
import { readHostPolicy } from '../src/sandbox/sharedSimulator.ts'

const [machineId, companyId, userId, projectId, accountId] = process.argv.slice(2)
if (process.platform !== 'darwin' || process.argv.length !== 7) {
    console.error('Usage on macOS: node --experimental-strip-types scripts/prepare-simulator-account.mjs MACHINE COMPANY USER PROJECT HAPPY_ACCOUNT')
    process.exit(1)
}
const { username, uid, homedir } = userInfo()
const proposed = JSON.stringify({ username, uid, machineId, companyId, userId, projectId, accountId }, null, 2)
if (process.geteuid() !== uid || !readHostPolicy(machineId, { username, uid, homedir, groups: process.getgroups() }, undefined, () => proposed)) {
    console.error('Use a dedicated non-admin sayios_ login, a private home (0700), and valid assignment IDs.')
    process.exit(1)
}
console.error(`Administrator must verify this assignment before installing /private/etc/aplus/ios-simulator-${uid}.json`)
console.log(proposed)
