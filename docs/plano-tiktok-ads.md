# TikTok Ads na Central de Contas

Proposta de implementação · 15/12/2026 · Sem alterações em produção

## Decisão

Manter uma única Central, com o mesmo Worker, D1, Cloudflare Access e Telegram. Compartilhar cadastro, pesquisa, auditoria, ações em lote e apresentação de planos. Separar a execução por plataforma. Facebook continua com o agente atual. TikTok usa a API for Business e tarefas confirmadas por um operador quando a API não cobre a ação.

Interpretar os três dias como **72 horas completas de preparação por perfil**, descontando pausas explícitas. Tratar a aprovação do anunciante como uma condição separada. A Central controla a classificação interna e os avisos. Ela não impede alguém de abrir uma campanha diretamente no Ads Manager. Não há garantia de aprovação após o prazo.

## Evidências no projeto

| Ponto | Comportamento atual | Consequência |
| --- | --- | --- |
| `src/index.js` em `createAccount` | Salva no D1, gera código FB e pode criar um perfil de navegador no Dolphin | Cadastrar um perfil na Central não cria uma conta na rede social |
| `src/warmup.js` em `createPlan` e `createPlansBatch` | Aceita 7, 14 ou 21 dias. Qualquer outro valor vira 7 | Alterar só o seletor para 3 não funciona |
| `migrations/0004_warmup.sql` e `agent/warm.mjs` | Fases restritas a perfil, página e BM. O agente exige um perfil Dolphin | Manter essa fila exclusiva do Facebook |
| `agentNext` e `agentLogSession` | Um avança pela comparação do início original com a meia-noite UTC. O outro avança por contagem de sessões e agenda em 12 h. Uma sessão com erro também incrementa a contagem | O número do dia pode avançar antes do tempo |
| `public/app.js` em `warmTxt` e `renderDrawerWarmup` | A lista assume 14 dias e o botão exige Dolphin | Mostrar o plano retornado pela API e aplicar requisitos por plataforma |
| `src/index.js` em `setStatus` e `src/monitor.js` em `runSync` | Há mudanças manuais, em lote e automáticas pela Meta. O fim de um plano não sincroniza o status do perfil | Aplicar a regra de prontidão no servidor em todos os caminhos |

**Reprodução local.** Executei o código de `handleWarmup` com SQLite em memória, migrações 0001–0004, relógio simulado e nenhuma chamada externa. Pedi 3 dias, 2 sessões diárias de 30 min, intervalo de 4 h, início às 12h UTC. O banco gravou 7 dias. As sessões começaram em 0h, 4h30, 17h, 21h30, 26h e 30h30, com os dias 1, 1, 2, 3, 4 e 5. Criar um teste de regressão desse cenário. Corrigir o calendário do Facebook em mudança independente, sem recalcular planos ativos silenciosamente.

## Experiência no painel

1. Em **Nova conta**, escolher **Facebook** ou **TikTok**. Na listagem, filtrar por **Todas**, **Facebook** ou **TikTok**. Identificar as linhas por plataforma e código. A plataforma fica fixa após a criação.
2. Para TikTok, oferecer **Criar conta de organização** ou **Vincular perfil existente**. Mostrar nome, usuário, região, responsável e Central de Negócios. Salvar um rascunho local em configuração antes de qualquer operação externa. Distinguir “Salvo na Central” de “Criado no TikTok”.
3. Em **Conta de anúncios**, escolher um anunciante autorizado ou criar um quando disponível. Mostrar ID, moeda, fuso, situação de análise, última consulta e acesso. Permitir vários anunciantes por perfil. Selecionar qual será validado no plano. Não pressupor um novo anunciante por perfil.
4. Em **Aquecimento**, mostrar para TikTok o botão **Iniciar preparação de 3 dias**, o tempo restante, a primeira liberação possível, as verificações e a próxima pendência. Ocultar página, BM, sessões, Dolphin e estado do agente. Exibir pausa, retomada, cancelamento e histórico. Permitir iniciar em lote com resultado por conta.
5. Levar o filtro de plataforma à busca, totais, fornecedores, histórico e integrações. Limpar seleções ocultas ao mudar de filtro. Manter o formulário atual do Facebook e seus planos de 7, 14 e 21 dias.

Exemplo do detalhe após 72 horas com revisão pendente

> **TT-125 · @minhamarca**  
> 72 de 72 horas concluídas · Aguardando análise do anunciante  
> O TikTok ainda não aprovou a conta de anúncios. A Central verificará novamente na próxima sincronização.

## Criação e vínculo

Separar três recursos. O perfil TikTok é a identidade pública. A Central de Negócios administra ativos e permissões. O anunciante é a conta de anúncios que recebe campanhas e faturamento.

- **Antes de habilitar a criação**, validar com a empresa o tipo de Central de Negócios, verificação, acesso de administrador, limite de criação e operações concedidas ao aplicativo. A criação de Conta de organização na Central exige verificação e administração. Para agência, verificar também a qualificação do cliente.
- **Primeira entrega** — orientar a criação no Business Center e importar ou vincular os IDs autorizados. No Brasil há criação de anunciantes por autoatendimento. Se o titular precisar autorizar, manter a operação pendente até a confirmação oficial. Não pedir senha ou código de login da organização na Central.
- **Criação integrada** — habilitar separadamente criação de Conta de organização, criação de anunciante e vínculo entre os dois, conforme acesso confirmado. Para empresas registradas no Brasil, prever a documentação de qualificação exigida pela API de criação de anunciantes. Preferir o envio no Business Center quando não houver fluxo aprovado para os documentos.
- **Evitar duplicatas** — registrar uma chave por operação, o recurso de destino, o responsável, o resultado e os IDs externos. Se houver timeout após envio, conciliar com o Business Center antes de tentar criar novamente. Exibir “Verificar criação” se o resultado for incerto.

## Cronograma e critérios de liberação

O relógio começa quando o operador inicia o plano de um perfil já criado ou vinculado e com acesso confirmado. Registrar o instante no Worker. Cada etapa gera tarefas e lembretes independentes. A equipe pode adiantar a configuração sem adiantar a liberação.

| Janela | Ação | Evidência esperada |
| --- | --- | --- |
| Dia 1 · 0 a 24 h | Conferir identidade, responsável, acesso à Central e segurança da conta | Perfil identificado e acesso validado |
| Dia 2 · 24 a 48 h | Conferir anunciante, vínculo para veiculação, faturamento e verificações solicitadas | Anunciante selecionado, permissões e configuração registradas |
| Dia 3 · 48 a 72 h | Revisar destino, criativos e, se a campanha usar conversões no site, testar eventos | Checklist concluído, com autor e horário das confirmações |
| A partir de 72 h | Consultar novamente situação do anunciante, acesso e vínculo | Liberar somente com evidência positiva e sem restrição |

Não incluir robôs de visualização, curtidas, comentários ou seguidores. A preparação consiste em configurar os ativos e verificar o acesso real. Não publicar campanhas nem gastar orçamento automaticamente.

### Regra no servidor

- Usar milissegundos UTC. Calcular tempo ativo por `(paused_at ?? now) - started_at - paused_ms`. Ao retomar, somar a duração da pausa a `paused_ms` uma única vez. Exibir horário local, limitar a etapa visual ao dia 3 e mostrar horas restantes. O dia 3 começa em 48 h, a conclusão só ocorre a partir de 72 h.
- Início válido muda `config → aquecendo` e grava histórico. Plano pausado não avança. Cancelamento devolve a `config` se o perfil ainda estiver em preparação. Um novo ciclo recebe outro início. Bloqueio ou inativação impede qualquer promoção automática e encerra o ciclo ativo com motivo.
- Aos 259.200.000 ms, exigir checklist obrigatório, o mesmo perfil, acesso e vínculo válidos e anunciante aprovado. Para integração automática, exigir consulta bem-sucedida após o prazo e recente, inicialmente até 20 min. Sem acesso à API, permitir conferência explícita no Business Center após o prazo, com operador, data e referência. Uma confirmação manual não sobrescreve uma negativa oficial.
- Se houver revisão pendente, acesso vencido, falha de consulta ou restrição, exibir o motivo real. Nunca converter falha de comunicação em bloqueio ou aprovação. Reavaliar pendências sem reiniciar as 72 h. Se o anunciante mudar, invalidar as confirmações específicas e exigir nova verificação do vínculo.
- Gravar conclusão, `pronta`, histórico e evento de notificação com escrita condicional e transação D1. Só promover se a conta ainda estiver em `aquecendo`, o plano continuar ativo e a evidência for válida. `anunciando` requer confirmação separada de veiculação. Mostrar prontidão apenas para o anunciante validado. Revogação posterior suspende a indicação de prontidão e gera alerta.
- Aplicar a mesma regra no cadastro, mudança individual, ação em lote e sincronização. Recusar atalhos para `pronta` e `anunciando`. Não aceitar data de início, plataforma substituta ou duração enviada pelo cliente para encurtar o plano.

## Implementação por entrega

### 1. Dados e isolamento

- Em `migrations/0005_platform.sql`, adicionar `accounts.platform` com valores `facebook` e `tiktok`, padrão `facebook`, e índice por plataforma e status. Preservar códigos e histórico existentes. Gerar prefixos FB e TT com o ID global. Não renomear `fb_pass` ou alterar sua chave de autenticação em `src/crypto.js`. O nome integra a cifra e o log de acessos tem restrição por campo.
- Separar `tiktok_profiles` (referência a accounts, ID externo único, usuário e região), `tiktok_connections` (Central, autorização criptografada e situação da sincronização), `tiktok_advertisers` e `tiktok_profile_advertisers` (vínculo e permissões). Armazenar IDs externos como texto. Não reutilizar os status numéricos nem a chave primária de `ad_accounts` da Meta.
- Em `src/index.js`, incluir plataforma na leitura, validar campos por rede, restringir criação e atualização do Dolphin a Facebook, inclusive pela rota manual. Restringir `linkAdAccount` e o bloqueio da Meta em `src/monitor.js` a Facebook. Em `src/warmup.js`, restringir criação individual, lote e fila do agente a Facebook.
- Só ativar o cadastro TikTok após instalar essas proteções. Manter compatibilidade com clientes antigos que omitem a plataforma ao cadastrar Facebook.

### 2. Fluxo de três dias e painel

- Em `migrations/0006_tiktok_readiness.sql`, criar `tiktok_plans`, `tiktok_checks` e registro de eventos. Índice único parcial por perfil para um plano ativo ou pausado. Salvar início, pausas acumuladas, alvo, estado, responsável e término. Registrar cada verificação com origem, data e resultado. Usar chave única de evento por plano, transição e versão para impedir notificações duplicadas.
- Em `src/tiktok/readiness.js`, concentrar cálculo, transições e avaliação das pendências. Em `src/tiktok/routes.js`, expor sob Cloudflare Access `/api/tiktok/plans`, `/batch`, `/:id/checks` e `/:id/{pause,resume,cancel}`. Usar o mesmo tratamento de erros do roteador principal. Separar IDs de planos por plataforma na interface.
- Em `public/index.html`, `public/app.js` e `public/styles.css`, adaptar título, filtros, formulário, detalhes, listagem e integração. Usar uma apresentação comum de progresso com dados do backend. Não inferir prazo por `created_at`. Atualizar a tela após ações e enquanto houver plano ativo.
- Reutilizar o cron de 10 min de `wrangler.jsonc` em `src/index.js` com execução isolada da Meta. Processar só planos vencidos ou com verificação pendente. Recuperar atrasos pelo horário persistido. A primeira execução elegível pode ocorrer depois das 72 h. Não depender da VPS ligada.

### 3. Monitoramento e criação via API

- Em `src/tiktok/client.js` e `src/tiktok/monitor.js`, implementar autorização do aplicativo, listagem de anunciantes autorizados, consulta de detalhes e vínculos. Validar o retorno OAuth com estado de uso único. Guardar segredos no Worker e tokens criptografados no D1. Omitir tokens e documentos de logs, navegador e Telegram.
- Confirmar na API da empresa quais sinais estão disponíveis antes de automatizar cada checklist. Exibir a origem da evidência e diferenciar aprovação, em análise, restrição e perda de acesso. Tratar paginação, limites e indisponibilidade. Isolar falhas por conexão e só marcar ausências após sincronização completa.
- Reutilizar o envio do Telegram com prefixo de plataforma, código, anunciante e motivo. Avisar sobre ação necessária, prazo concluído com pendências, liberação, restrições e perda de acesso. Separar resumos e gastos por moeda. Registrar falhas de entrega para nova tentativa sem repetir a transição.
- Habilitar operações de criação por permissão e registrar tentativas em tabela própria. Garantir que a sincronização agendada só consulte os ativos. Criações externas partem de ações explícitas na interface.

## Critérios de aceite e implantação

| Teste | Resultado esperado |
| --- | --- |
| Migrar cópia local com Facebook, inclusive plano ativo | IDs, senhas legíveis, histórico, vínculos e fila preservados |
| Criar TikTok com Dolphin automático habilitado | Nenhuma chamada ao Dolphin, agente ou Graph API para o perfil |
| Tentar vincular conta Meta a TikTok ou enviar lote misto | Rejeição por item incompatível, sem alteração indevida |
| Iniciar duas vezes em paralelo | Um plano ativo, um registro de início |
| Relógio em 24 h, 48 h e 71h59min59s | Dias 2, 3 e 3, sempre sem liberação |
| Início segunda às 10h, pausa de 6 h | Liberação possível só a partir de quinta às 16h no mesmo fuso |
| Revisão pendente às 72 h, aprovação às 80 h | Pendente até nova verificação positiva, sem reiniciar |
| Cancelamento, bloqueio ou perda de acesso durante a consulta | Resposta tardia não promove a conta |
| Cron repetido, indisponível ou atrasado | Sem adiantar o prazo, duplicar histórico ou reenviar evento já entregue |
| Cadastro direto ou lote tentando pular para pronta | Servidor impede a transição mesmo sem frontend |
| Timeout ao criar anunciante | Conferir resultado remoto antes de qualquer novo envio |

Executar testes de relógio com `node --test`, integração com D1 local e respostas simuladas dos provedores. Validar o painel com as duas redes. A suíte original passou nos 33 testes existentes, sem cobertura do calendário de aquecimento. Publicar primeiro as migrações aditivas e proteções, depois habilitar TikTok para um perfil piloto. Para reverter, desativar novas operações TikTok e preservar dados e bloqueios de isolamento. Não voltar a uma versão que trate todos os registros como Facebook.

## Referências oficiais

- [Conta de organização na Central de Negócios](https://ads.tiktok.com/resources/help/article/how-to-create-an-organization-account-in-business-center?lang=pt)
- [Criação de contas de anúncios e limites](https://ads.tiktok.com/resources/help/article/create-ad-accounts-in-business-center?lang=pt)
- [Países com autoatendimento](https://ads.tiktok.com/resources/help/article/available-countries-and-regions-for-ad-account-creation-in-bc?lang=pt)
- [Vínculo de identidades e anunciantes](https://ads.tiktok.com/resources/help/article/how-to-link-a-tiktok-account-for-ad-delivery-to-ad-accounts-in-tiktok?lang=pt)
- [Documentos para criação via API](https://business-api.tiktok.com/portal/docs/upload-a-business-certificate/v1.3)
- [SDK oficial da API for Business](https://github.com/tiktok/tiktok-business-api-sdk)
- [Análise de contas](https://ads.tiktok.com/resources/help/article/account-approval-faq)
- [Política de contas de anunciantes](https://ads.tiktok.com/resources/help/article/actor-policy?lang=en)
