# PoC MCP Apps - Notícia de Fato (Cadastro simplificado)

Monorepo `pnpm` com:
- `/Users/joaopiga/Desenvolvimento/poc-mcp-apps/apps/mcp-server` (Node + TypeScript + MCP SDK)
- `/Users/joaopiga/Desenvolvimento/poc-mcp-apps/apps/ui` (Next.js + componentes estilo shadcn/ui)
- `/Users/joaopiga/Desenvolvimento/poc-mcp-apps/packages/form-spec` (contrato TypeScript do `FormSpec`)

## Stack SDK (quickstart)
- `@modelcontextprotocol/sdk`
- `@modelcontextprotocol/ext-apps`

No servidor:
- `McpServer`
- `StreamableHTTPServerTransport`
- `createMcpExpressApp`
- `registerAppTool` + `registerAppResource`

No widget:
- `App` + `PostMessageTransport`
- handlers `ontoolinput` e `ontoolresult`
- `callServerTool` para submit de formulário

## O que esta PoC valida
- Tool -> UI linking com `_meta.ui.resourceUri = "ui://nf/forms"`
- Widget UI orientado por `FormSpec` JSON (sem telas hardcoded por etapa)
- Bridge JSON-RPC no devhost (`ui/initialize`, `ui/notifications/tool-input`, `ui/notifications/tool-result`, `tools/call`)
- Motor de fluxo simples no backend com validação e armazenamento em memória

## Tools expostas
- `nf_start_case`
- `nf_get_task_form`
- `nf_submit_task_form`

## Endpoints
- MCP (SDK): `POST/GET/DELETE http://localhost:4000/mcp`
- Compatibilidade devhost: `POST http://localhost:4000/tools/call`

Exemplo `/tools/call`:
```json
{
  "toolName": "nf_get_task_form",
  "arguments": { "caseId": "NF-...", "taskId": "classificacao" }
}
```

## Como rodar
1. `pnpm install`
2. `pnpm dev`
3. Abrir `http://localhost:3000/devhost`

Portas:
- UI Next: `3000`
- MCP server: `4000`

## Como testar (fim a fim)
1. Abra `http://localhost:3000/devhost`
2. Clique em `Iniciar caso`
3. Preencha `classificacao` e clique `Concluir etapa`
4. Continue em `fatos`, `envolvidos`, `revisao`, `encaminhamento`
5. Em `encaminhamento`, confirme e conclua
6. Verifique status final `done` no widget

## Detalhes do fluxo
- `nf_start_case`: cria `caseId` e inicia em `classificacao`
- `nf_get_task_form`: retorna `structuredContent = { formSpec, caseSnapshot, taskId, status }`
- `nf_submit_task_form`:
  - valida payload (required + tipo + options + regras condicionais)
  - salva em memória
  - `action=draft`: permanece na etapa
  - `action=complete`: avança etapa (`classificacao -> fatos -> envolvidos -> revisao -> encaminhamento -> done`)

## Regras de formulário suportadas
- `visibleIf`
- `required`
- Validação backend:
  - required
  - tipos
  - opções de select
  - `justificativaSigilo` obrigatória quando `sigilo=true`

## Arquitetura de mensagens (devhost)
- Devhost responde o handshake do SDK:
  - `ui/initialize`
- Devhost envia para o widget:
  - `ui/notifications/tool-input`
  - `ui/notifications/tool-result`
- Widget envia ao host:
  - `tools/call`
- Devhost encaminha `tools/call` via HTTP para MCP server (`/tools/call`) e devolve resposta JSON-RPC ao widget

## Estrutura principal
- `/Users/joaopiga/Desenvolvimento/poc-mcp-apps/apps/mcp-server/src/index.ts`
- `/Users/joaopiga/Desenvolvimento/poc-mcp-apps/apps/mcp-server/src/flow-engine.ts`
- `/Users/joaopiga/Desenvolvimento/poc-mcp-apps/apps/ui/src/components/dynamic-form-renderer.tsx`
- `/Users/joaopiga/Desenvolvimento/poc-mcp-apps/apps/ui/src/components/widget-shell.tsx`
- `/Users/joaopiga/Desenvolvimento/poc-mcp-apps/apps/ui/src/components/devhost-client.tsx`
- `/Users/joaopiga/Desenvolvimento/poc-mcp-apps/packages/form-spec/src/index.ts`
