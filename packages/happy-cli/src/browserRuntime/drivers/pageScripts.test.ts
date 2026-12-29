// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { COLLECT_FRAME } from './pageScripts'

// The real-Chrome suite (cdpDriver.poc.test.ts) covers type flips, autocomplete and CSS masking. The vault mark is set by
// another fixed script in the same isolated world, which that suite cannot reach, so it is checked here.
// happy-cli is type-checked without the DOM lib (see pageScripts.ts), so the jsdom document is reached untyped.
const document = (globalThis as unknown as { document: any }).document
const collectFrame = new Function(`return (${COLLECT_FRAME})`)() as (limits: { maxElements: number; maxTextChars: number }, scope: null) => { json: string }
const elements = (maxElements = 50) => JSON.parse(collectFrame({ maxElements, maxTextChars: 1000 }, null).json).elements as Array<{ name: string; value?: string }>
const values = (maxElements = 50) => elements(maxElements)
    .reduce<Record<string, string | undefined>>((out, element) => ({ ...out, [element.name]: element.value }), {})

afterEach(() => {
    document.body.innerHTML = ''
    delete (globalThis as Record<string, unknown>).sayBrowserVaultFilledFields
    delete (globalThis as Record<string, unknown>).sayBrowserPasswordFields
    delete (globalThis as Record<string, unknown>).sayBrowserPasswordKeys
})

describe('COLLECT_FRAME secret fields', () => {
    it('protects indirectly labelled secrets and card selects', () => {
        document.body.innerHTML = '<span id="otp-label">인증번호</span><input aria-labelledby="otp-label" value="123"><input title="비밀번호" value="pw"><select aria-label="Month" autocomplete="cc-exp-month"><option value="08">August</option></select>'
        expect(values()).toEqual({ 인증번호: undefined, 비밀번호: undefined, Month: undefined })
    })
    it('also hides Korean identifiers, card autocomplete and camel case secrets', () => {
        document.body.innerHTML = '<input aria-label="인증번호" value="123"><input aria-label="Expiry" autocomplete="cc-exp" value="05/27"><input aria-label="customerPin" value="456">'
        expect(values()).toEqual({ 인증번호: undefined, Expiry: undefined, customerPin: undefined })
    })
    it('does not read fields the Say Browser login vault filled', () => {
        document.body.innerHTML = '<input aria-label="User" value="vault-user"><input aria-label="Other" value="typed">'
        ;(globalThis as Record<string, unknown>).sayBrowserVaultFilledFields = new WeakSet([document.querySelector('input')])
        expect(values()).toEqual({ User: undefined, Other: 'typed' })
    })

    it('keeps hiding a field once it was read as a password in this document', () => {
        document.body.innerHTML = '<input aria-label="Secret" type="password" value="pw-1">'
        expect(values()).toEqual({ Secret: undefined })
        document.querySelector('input').type = 'text'
        expect(values()).toEqual({ Secret: undefined })
    })

    // Many "show password" toggles render a new text input instead of changing type on the same element.
    it('hides a text field that replaced a remembered password field of the same name or id', () => {
        document.body.innerHTML = '<input aria-label="Secret" type="password" name="pw" value="pw-2"><input aria-label="Pin" type="password" id="pin" value="9">'
        values()
        document.body.innerHTML = '<input aria-label="Secret" type="text" name="pw" value="pw-2"><input aria-label="Pin" id="pin" value="9"><input aria-label="Nick" name="nick" value="me">'
        expect(values()).toEqual({ Secret: undefined, Pin: undefined, Nick: 'me' })
    })

    it('remembers password fields even when the element limit cuts them off', () => {
        document.body.innerHTML = '<input aria-label="First" value="a"><input aria-label="Secret" type="password" value="pw-3">'
        values(1)
        document.querySelectorAll('input')[1].type = 'text'
        expect(values()).toEqual({ First: 'a', Secret: undefined })
    })

    it('applies the same rules to a textarea', () => {
        document.body.innerHTML = '<textarea aria-label="Code" autocomplete="one-time-code">123456</textarea><textarea aria-label="Note">hi</textarea>'
        expect(values()).toEqual({ Code: undefined, Note: 'hi' })
    })

    // An unlabelled textarea is named by its text, which is its value: a secret one must not leak through the name.
    it('does not name a secret textarea by its text', () => {
        document.body.innerHTML = '<textarea autocomplete="one-time-code" name="otp">secret-123456</textarea><textarea>public note</textarea>'
        expect(elements().map((element) => element.name)).toEqual(['otp', 'public note'])
    })

    it('remembers a password field inside a shadow root even past the element limit', () => {
        document.body.innerHTML = '<input aria-label="First" value="a"><div id="host"></div>'
        const shadow = document.getElementById('host').attachShadow({ mode: 'open' })
        shadow.innerHTML = '<input aria-label="Shadow secret" type="password" value="sp">'
        values(1)
        shadow.querySelector('input').type = 'text'
        expect(values()).toEqual({ First: 'a', 'Shadow secret': undefined })
    })
})
