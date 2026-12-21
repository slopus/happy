# Mobile glossary

Use these terms for the same concepts across iOS and Android. Inflect them for
the sentence and follow local capitalization and number rules. Product names
such as Happy Agent, Happy Cloud and Codex keep their spelling.

| Language | Agent | Task | Vault | Credits | Workspace | Permissions |
| --- | --- | --- | --- | --- | --- | --- |
| English | agent | task | vault | credits | workspace | permissions |
| Català | agent | tasca | caixa forta | crèdits | espai de treball | permisos |
| Deutsch | Agent | Aufgabe | Tresor | Guthaben | Workspace | Berechtigungen |
| Español | agente | tarea | bóveda | créditos | espacio de trabajo | permisos |
| Français | agent | tâche | coffre | crédits | espace de travail | autorisations |
| Italiano | agente | attività | vault | crediti | workspace | permessi |
| 日本語 | エージェント | タスク | ボールト | クレジット | ワークスペース | 権限 |
| 한국어 | 에이전트 | 작업 | 볼트 | 크레딧 | 워크스페이스 | 권한 |
| Polski | agent | zadanie | skarbiec | środki | obszar roboczy | uprawnienia |
| Português | agente | tarefa | cofre | créditos | espaço de trabalho | permissões |
| Русский | агент | задача | хранилище | средства | рабочая область | разрешения |
| 简体中文 | 智能体 | 任务 | 保管库 | 额度 | 工作区 | 权限 |
| 繁體中文 | 代理 | 任務 | 保管庫 | 額度 | 工作區 | 權限 |

An **agent** does the work. A **task** is a unit of work assigned to it. A
**vault** stores team files. A **workspace** is the working environment for
a task. **Permissions** determine which actions are allowed and when the user
is asked. **Credits** are the balance available to spend. For a promotion,
use the local equivalent of “bonus” if “credit” would suggest borrowing money.

## Check the wording in context

- **Agent settings.** Read the option title and subtitle together. Workspace
  runs in a sandbox and can request more access. Default follows the user's
  Codex settings. Automatic edits proceed without asking. Make the lack of
  confirmation explicit when translating “Never asks for approval”.
- **Invitations and account access.** Read both buttons aloud. Cancel closes
  the dialog. Revoke invalidates the invitation. Use `cloudInvites.revokeMessage`
  for an invitation to an address and `cloudInvites.revokeLinkMessage` for
  an invite link. The address itself still works. Identify which device gains
  access in a pairing flow. If signing out loses the only key, preserve the
  warning that the account can no longer be opened on *any* phone.
- **Payments and voice.** When a purchase has already been received, Happy
  retries confirmation. The `native.agentVoice.back` label sits beside the
  date and time when more calling minutes become available.
- **Setup and recovery.** Keep commands and flags verbatim. Quote the actual
  desktop control in the computer step. `computerStep.desktopButton` must
  match Desktop’s `onboarding.cloudConnect.mobileOnboarding` in each language.
  The phone’s `onboarding.scanButton` is the caption Desktop quotes in
  `onboarding.desktopMobile.scanQrCode`. Check both directions when changing either.
