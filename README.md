# Central de Contas · Facebook Ads

Sistema interno para controlar os perfis do Facebook usados nos anúncios: status, acessos (e-mail e senha do Facebook e da caixa de e-mail, com botão de copiar), fornecedor, valor pago, histórico e auditoria.

- **Onde roda:** Cloudflare Workers (site + API) e Cloudflare D1 (banco de dados).
- **Quem entra:** só quem passa pelo **Cloudflare Access** com um e-mail liberado por vocês.
- **Senhas:** criptografadas (AES-256-GCM) antes de ir para o banco. A chave fica num *secret* do Worker, nunca no banco nem no código.
- **Auditoria:** toda mudança de status e todo uso de senha (mostrar ou copiar) fica registrado com o e-mail de quem fez.
- **Monitoramento:** a cada 10 minutos o sistema lê a situação das contas de anúncio na API oficial da Meta (só leitura) e avisa num grupo do Telegram quando alguma muda.

---

## Situação atual (12/12/2026)

Já publicado e protegido. Os passos da seção 2 já foram feitos nesta conta e ficam aqui como referência.

- **Endereço:** https://central-contas-fb.devcristiano-rodrigues-cbb.workers.dev
- **Quem entra:** membros da conta Cloudflare (política "Cloudflare account" no Access).
- **Banco:** D1 `central-contas-fb`, vazio. Migrações `0001` e `0002` aplicadas.
- **Integrações:** funcionando. Meta: app *Central de Contas* e usuário do sistema *ZivoMonitor* (Employee, só `ads_read`) no BM Zivo Agents, conexão "ZIVOMONITOR" no painel vendo a AD 01. Telegram: bot *@zivo_alertas_contas_bot* enviando para o grupo *Alertas Central de Contas*.
- **Chave das senhas:** cadastrada como secret `ENCRYPTION_KEY`. A cópia em `CHAVE-DAS-SENHAS-PRODUCAO.txt` deve ir para o gerenciador de senhas, e o arquivo deve ser apagado depois.
- **Para publicar uma mudança no código:** `npm run deploy`.

---

## 1. Rodar no seu computador (para testar)

Precisa do Node.js 20 ou mais novo.

```powershell
npm install
copy .dev.vars.example .dev.vars
npm run gen:key
```

Abra o `.dev.vars` e cole a chave gerada em `ENCRYPTION_KEY=`. Depois:

```powershell
npm run db:migrate:local
npm run seed:local
npm run dev
```

Abra http://localhost:8787. No computador local o login do Access é simulado com o e-mail em `DEV_BYPASS_EMAIL`. Isso **só funciona em localhost** e o arquivo `.dev.vars` nunca vai para a Cloudflare.

- `npm run seed:local` cria 124 contas fictícias. Para apagar e recriar: `npm run seed:local -- --reset`.
- `npm test` roda os testes de login (validação do token do Access) e de criptografia.
- No Windows, deixe o projeto numa pasta de caminho curto (ex.: `C:\projetos\central-contas-fb`). Caminhos muito longos impedem o Wrangler de iniciar o banco local.

---

## 2. Publicar na Cloudflare

Faça na ordem. Os comandos rodam dentro da pasta do projeto.

### 2.1 Entrar na sua conta

```powershell
npx wrangler login
```

### 2.2 Criar o banco

```powershell
npx wrangler d1 create central-contas-fb
```

Copie o `database_id` que aparecer e cole no `wrangler.jsonc`, no lugar de `00000000-0000-0000-0000-000000000000`. Depois crie as tabelas:

```powershell
npm run db:migrate:remote
```

### 2.3 Criar a chave das senhas

Gere uma chave **nova** (não use a do `.dev.vars`) e cadastre como secret:

```powershell
npm run gen:key
```

```powershell
npx wrangler secret put ENCRYPTION_KEY
```

Cole a chave quando o comando pedir.

> **Guarde essa chave no gerenciador de senhas da empresa.** Sem ela, nenhuma senha salva pode ser lida de novo, nem por vocês. E não troque a chave depois de cadastrar contas: as senhas antigas deixariam de abrir.

### 2.4 Publicar

```powershell
npm run deploy
```

O endereço fica parecido com `https://central-contas-fb.<sua-conta>.workers.dev`. Ao abrir agora, aparece **"Configuração pendente"**. É de propósito: sem o Access configurado, o sistema não abre para ninguém.

### 2.5 Proteger com o Cloudflare Access

No painel da Cloudflare:

1. **Workers & Pages → central-contas-fb → aba Access → Protect this Worker behind Access.**
2. Em *Scope*, escolha **All traffic**.
3. Em *Authentication policy → Add policy*, escolha **Cloudflare account** ("Only members of this Cloudflare account can reach this Worker"). Assim, só quem é membro da sua conta Cloudflare entra.
4. Clique em **Apply Access**.
5. Na mesma aba aparecem os *Application values*: copie o **AUD tag**. O **team domain** é o endereço do JWKS sem o `https://` e sem o `/cdn-cgi/...` (ex.: `suaempresa.cloudflareaccess.com`).

Para liberar só alguns e-mails, em vez de todos os membros da conta, troque a política por uma lista de e-mails (Zero Trust → Access controls → Policies) ou use `ADMIN_EMAILS` no passo seguinte.

### 2.6 Ligar o Worker ao Access

No `wrangler.jsonc`, preencha:

```jsonc
"vars": {
  "ACCESS_TEAM_DOMAIN": "suaempresa.cloudflareaccess.com",
  "ACCESS_AUD": "o AUD copiado no passo 2.5",
  "ADMIN_EMAILS": "admin1@suaempresa.com.br, admin2@suaempresa.com.br"
}
```

`ADMIN_EMAILS` é opcional. Ele funciona como uma segunda trava: mesmo que alguém mude a política do Access por engano, o sistema só aceita esses e-mails. Deixe vazio para confiar só no Access.

Publique de novo:

```powershell
npm run deploy
```

### 2.7 Conferir

Abra o endereço numa janela anônima. Deve aparecer a tela de login da Cloudflare. Depois de entrar com um e-mail liberado, o sistema abre, e o e-mail aparece no canto inferior esquerdo. Um e-mail não liberado nem chega no sistema.

---

## 3. Dia a dia

- **Acesso rápido:** abra a conta e use o botão de copiar ao lado de cada campo. As senhas aparecem escondidas; o olho mostra por 30 segundos.
- **Status:** escreva o motivo (opcional) e clique no novo status. Para mudar várias de uma vez, marque as caixas na lista.
- **Fornecedor:** cole o link do pedido e o valor pago. A tela *Fornecedores* agrupa pelo domínio do link e mostra taxa de bloqueio, tempo até bloquear e custo por conta ativa.
- **Auditoria:** lista quem mudou o quê e quem mostrou ou copiou cada senha.
- **Excluir conta:** não existe nesta versão, para não perder histórico. Use o status *Inativa*.

### 3.1 Integrações: monitoramento e alertas no Telegram

Tudo pelo painel, sem programar. A tela *Integrações* mostra os três passos e marca cada um quando fica pronto.

**Passo 1 · Conectar a Meta (um token por Business Manager)**

1. Em **developers.facebook.com** → Meus apps → **Criar aplicativo**. Caso de uso **Criar e gerenciar anúncios com a API de Marketing**, selecione o seu Business Manager. Não precisa publicar o app.
2. Em **business.facebook.com** → Configurações → Usuários → **Usuários do sistema** → Adicionar. Nome sem espaços (a Meta recusou "Central de Contas"; foi usado *ZivoMonitor*). Função: **Funcionário (Employee)**.
3. No usuário do sistema: **Atribuir ativos** → Contas de anúncios → marque todas (inclusive as que clientes compartilharam com vocês) com **Ver desempenho**; Apps → o app do passo 1 com **Desenvolver app**.
4. **Gerar token** → escolha o app do passo 1 → validade **Nunca** → só a permissão `ads_read`.
5. No painel: *Integrações* → **Conectar Business Manager** → dê um nome e cole o token. O painel testa o token e já lista as contas de anúncio.

Conta de anúncio nova: atribua ao mesmo usuário do sistema que ela aparece sozinha na próxima verificação.

**Passo 2 · Conectar o Telegram**

1. No Telegram, abra o **@BotFather**, mande `/newbot` e escolha um nome. Ele devolve um token (`123456789:AAE…`).
2. No painel, cole o token em *Telegram* → **Salvar token**.
3. Crie um grupo com a equipe, adicione o bot e mande `/start@nome_do_bot` no grupo.
4. No painel, **Procurar grupos** → **Usar este**. O bot manda uma mensagem de confirmação no grupo.

Use um bot só para isso: se o bot estiver ligado a outro sistema (webhook), o painel avisa.

**Passo 3 · Vincular as contas de anúncio aos perfis**

Na tabela *Contas de anúncio*, escolha o perfil de cada uma. Assim o alerta diz de qual perfil é, o detalhe do perfil mostra as contas de anúncio dele e a lista de contas marca "conta de anúncio com problema".

**O que chega no Telegram**

- 🔴 conta de anúncio desativada ou encerrada, com o motivo da Meta;
- 🟡 pagamento pendente, análise de risco ou período de carência;
- 🟢 conta voltou a ficar ativa;
- ⚪ conta sumiu do acesso do token;
- ⚠️ token parou de funcionar (avisa uma vez, e avisa de novo quando voltar);
- ☀️ resumo diário às 08:00 (horário de Brasília).

Vários alertas da mesma rodada vão numa mensagem só. Sem mudança, sem mensagem.

**Opções** (na própria tela): ligar/desligar alertas, resumo diário e **mover o perfil para Bloqueada sozinho** quando todas as contas de anúncio dele forem desativadas. Essa mudança fica no histórico como *Monitor automático*.

Os tokens ficam criptografados com a mesma chave das senhas e nunca voltam para a tela. Quem conecta, troca ou remove um token aparece na *Auditoria*.

## 4. Backup

O D1 guarda um histórico de alterações que permite voltar o banco no tempo (Time Travel). Para ter uma cópia sua:

```powershell
npx wrangler d1 export central-contas-fb --remote --output backup.sql
```

As senhas saem criptografadas no arquivo. Mesmo assim, guarde o backup em lugar restrito.

## 5. Estrutura

| Arquivo | O que faz |
|---|---|
| `src/index.js` | API e entrega das páginas; nada sai sem login válido |
| `src/auth.js` | Confere o token do Cloudflare Access (assinatura, AUD, emissor, validade) |
| `src/crypto.js` | Criptografa e decifra as senhas e os tokens |
| `src/monitor.js` | Verificação na Meta, alertas e resumo diário no Telegram |
| `migrations/0001_init.sql` | Tabelas: contas, histórico de status, uso de senhas |
| `migrations/0002_integrations.sql` | Tabelas: conexões da Meta, contas de anúncio, alertas, configurações |
| `public/` | Interface (HTML, CSS e JavaScript, sem build) |
| `scripts/seed-local.mjs` | Dados fictícios para testar localmente |
| `test/` | Testes automáticos |

## 6. Segurança, em resumo

- Todo pedido passa pelo Worker antes de qualquer página ou dado. O Worker confere a assinatura do token do Access com as chaves públicas do seu time, além do AUD, do emissor e da validade.
- A lista de contas nunca traz senhas. Uma senha só sai do servidor quando alguém clica para mostrar ou copiar, e esse clique fica na auditoria.
- Cada senha é cifrada junto com o nome do campo: uma senha do Facebook não pode ser movida para o campo de senha do e-mail no banco e continuar abrindo.
- A API só aceita escrita em JSON, o que bloqueia formulários de outros sites. As páginas não podem ser embutidas em outros sites e não ficam em cache.
- O login simulado de desenvolvimento só vale em `localhost` e só se `DEV_BYPASS_EMAIL` existir no `.dev.vars`, que não vai para o deploy.
- O monitor só lê dados na Meta (`ads_read`); não cria, pausa nem altera nada lá.
