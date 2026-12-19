#!/usr/bin/env python3
"""Seed a throwaway HOME with FAKE, invalid Claude Code and Codex sign-ins,
so a computer's sign-in discovery has something to offer. No real token."""
import base64, json, os, sys, time
home = sys.argv[1]
def b64(o): return base64.urlsafe_b64encode(json.dumps(o).encode()).rstrip(b"=").decode()
os.makedirs(f"{home}/.claude", exist_ok=True)
os.makedirs(f"{home}/.codex", exist_ok=True)
exp = int((time.time() + 3600 * 24 * 30) * 1000)
json.dump({"claudeAiOauth": {"accessToken": "sk-ant-oat01-FAKE-e2e-onboarding-test-not-a-real-token",
    "refreshToken": "sk-ant-ort01-FAKE-e2e-onboarding-test-not-a-real-token", "expiresAt": exp,
    "scopes": ["user:inference", "user:profile"], "subscriptionType": "max"}},
    open(f"{home}/.claude/.credentials.json", "w"))
json.dump({"oauthAccount": {"emailAddress": "e2e-fake@example.com", "organizationName": "E2E fake"},
    "hasCompletedOnboarding": True}, open(f"{home}/.claude.json", "w"))
claims = {"email": "e2e-fake@example.com", "exp": int(time.time()) + 3600 * 24 * 30,
          "https://api.openai.com/auth": {"chatgpt_plan_type": "plus", "chatgpt_account_id": "fake-e2e"}}
jwt = f"{b64({'alg': 'none'})}.{b64(claims)}.fake"
json.dump({"OPENAI_API_KEY": None, "tokens": {"id_token": jwt, "access_token": jwt,
    "refresh_token": "rt_FAKE_e2e_onboarding_test", "account_id": "fake-e2e"},
    "last_refresh": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())},
    open(f"{home}/.codex/auth.json", "w"))
for p in [".claude/.credentials.json", ".codex/auth.json"]: os.chmod(f"{home}/{p}", 0o600)
print("seeded", home)
