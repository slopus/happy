export const pageCoreV1 = String.raw`
  const secretWords = /비밀번호|인증번호|보안코드|카드번호|주민|계좌/
  const privateTerms = new Set(['password', 'passwd', 'pwd', 'pin', 'otp', 'cvc', 'cvv', 'card', 'ssn'])
  function privateFieldWords(words) {
    return secretWords.test(words) || words.replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase().split(/[^a-z0-9]+/).some(word => privateTerms.has(word))
  }
  function recordKeys(node, parentOf = element => element.assignedSlot || element.parentElement || element.getRootNode().host) {
    const keys = []
    for (let current = node; current; current = parentOf(current)) {
      const id = current.getAttribute('data-id'), key = current.getAttribute('data-key')
      if (id !== null || key !== null) keys.push([id, key, current.id])
    }
    if (node.getAttribute('role') === 'option') keys.push([node.getAttribute('data-value'), node.getAttribute('aria-selected')])
    return keys
  }
  function rankControls(nodes, limit, usable, hit, inDialog, named) {
    const dialogs = [], visible = [], seen = new Set()
    for (const node of nodes) {
      if (!hit(node)) continue
      seen.add(node)
      ;(inDialog(node) ? dialogs : visible).push(node)
    }
    function namedFirst(group) {
      const names = new Set(group.filter(named))
      return [...names, ...group.filter(node => !names.has(node))]
    }
    const targets = namedFirst(dialogs).concat(namedFirst(visible)).slice(0, limit)
    for (const node of nodes) {
      if (targets.length >= limit) break
      if (!seen.has(node) && usable(node)) targets.push(node)
    }
    return { targets, onScreen: seen.size }
  }
`
