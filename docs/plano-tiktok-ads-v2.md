# TikTok Ads na Central de Contas · Plano v2

15/12/2026 · Proposta para o painel com histórico de atividades

Esta revisão substitui o [plano inicial](plano-tiktok-ads.md) como referência de implementação. A análise inclui as alterações locais ainda fora do Git. Nenhum dado de produção ou anunciante real foi consultado.

## Decisão para a operação nos EUA

**Validar o mercado antes de iniciar as 72 horas.** Selecionar um anunciante autorizado, o objetivo e o posicionamento da campanha. Confirmar se Estados Unidos aparece como destino nessa configuração. O país de registro do anunciante, a região do perfil e o mercado da campanha são dados diferentes.

O primeiro piloto pode ser feito no Ads Manager pelo computador. Selecionar o anunciante, abrir um grupo de anúncios em rascunho, escolher objetivo e posicionamento reais e conferir a lista de localizações. Registrar o resultado, a data e o responsável, sem publicar nem gastar. Se o destino estiver indisponível, verificar a elegibilidade com o suporte da plataforma antes de criar outros ativos. Se a conta já oferece o destino, reutilizá-la quando fizer sentido para a marca.

### Mercado americano, continuidade e limites

Na [tabela de autoatendimento do TikTok](https://ads.tiktok.com/resources/help/article/placements-available-locations?redirected=1) consultada em 15/12/2026, os EUA aparecem entre os destinos de anunciantes registrados nos EUA e estão ausentes da lista brasileira. Usar essa tabela como orientação inicial. Não fixar a matriz no código. Para contas gerenciadas, confirmar as condições com o representante. Quando houver uma empresa americana que seja de fato a anunciante, validar sua elegibilidade e [documentação empresarial](https://ads.tiktok.com/resources/help/article/acceptable-documents-for-business-verification?lang=en).

Separar os indicadores por anunciante. O país de registro e o tempo de preparação não devem gerar previsão de tolerância a bloqueios ou bônus de limite.

| Indicador no detalhe | Ação da Central |
| --- | --- |
| [Saúde da conta](https://ads.tiktok.com/resources/help/article/about-ad-account-health-in-tiktok-ads-manager?lang=en) | Registrar status, motivo e última atualização. Alertar ao entrar em atenção ou suspensão. Mostrar qual ação precisa de revisão e acompanhar a contestação |
| [Teto de investimento configurado](https://ads.tiktok.com/resources/help/article/how-to-use-budget-manager?lang=pt) | Mostrar valor, período, moeda, gasto acumulado e saldo do teto. Alertar antes de atingir o valor definido pela equipe |
| [Limiar de cobrança automática](https://ads.tiktok.com/resources/help/article/track-your-billing-threshold-and-bill-date-in-tiktok-business-center) | Informar valor e próxima data de cobrança em campo separado. Atingir esse limiar não esgota o orçamento |
| [Linha para faturamento mensal](https://ads.tiktok.com/resources/help/article/how-to-apply-for-a-credit-line-on-business-center) | Exibir apenas quando concedida. Registrar solicitações de revisão com o suporte |
| [Cota de grupos de anúncios](https://ads.tiktok.com/resources/help/article/ad-account-limits?lang=en&redirected=2) | Mostrar quantidade usada e disponível quando informada pela plataforma |

Quando o dado não estiver disponível via API, oferecer registro manual com origem e data. Valor desconhecido deve aparecer como “Não informado”. Testar que a cobrança automática não marque o teto como esgotado e que uma advertência não seja tratada como suspensão.

## Contingência para manter a aquisição nos EUA

Prioridade do piloto. Para cada oferta, identificar quais interrupções cortariam todo o tráfego e ensaiar a recuperação antes de aumentar a verba. As 72 h são uma regra interna de preparação. Elas não oferecem proteção contra suspensão.

### Cobertura por oferta

Adicionar **Contingência** ao detalhe da oferta. Relacionar oferta, mercado, canal, anunciante, campanha, destino, evento de conversão, responsável e substituto. Reutilizar os vínculos existentes da Meta. O piloto pode registrar a campanha manualmente quando a integração só informar a conta.

- **Canal alternativo testado** exige campanha da mesma oferta para os EUA em outro canal autorizado, revisão aprovada, entrega e rastreamento conferidos, com data e evidência. Meta Ads é o primeiro candidato porque já está integrado à Central. Confirmar capacidade antes de transferir verba. Uma conta cadastrada ou campanha em rascunho não conta como cobertura testada.
- **Dependências comuns** incluem domínio, checkout, forma de pagamento e operador. Se os dois canais dependem de um checkout fora do ar, indicar indisponibilidade nos dois. Se a oferta ou página estiver sob suspeita de violação, interromper a expansão até revisar e corrigir a causa.
- **Exposição** mostrar a parcela do gasto da oferta concentrada no canal afetado nos últimos sete dias completos, comparando apenas valores da mesma moeda e período. Exibir “Dados insuficientes” se não houver detalhamento por campanha ou cobertura completa. Não tratar gasto como previsão de perda de vendas.
- **Orçamento** registrar teto diário total, moeda, fuso e aprovador. Com gasto atualizado, descontar o já consumido e o ainda comprometido nos demais canais. O painel só sugere uma realocação dentro do saldo. Não movimenta verba. Dados incompletos ou defasados exigem conciliação manual.

### Resposta por incidente

| Sinal | Ação proposta | Critério de recuperação |
| --- | --- | --- |
| Operador sem acesso | Acionar segundo administrador autorizado com login individual e autenticação em duas etapas. Recuperar acesso pelo fluxo oficial | Acesso e permissões conferidos |
| API sem resposta ou token expirado | Exibir monitoramento indisponível, mostrar último sucesso e verificar no Ads Manager. Não inferir suspensão | Nova consulta autorizada e completa |
| Cobrança recusada | Acionar financeiro, conferir método adicional válido e saldo em aberto na plataforma | Pendência regularizada e entrega conferida |
| Anúncio reprovado | Isolar o anúncio afetado, revisar motivo, conteúdo, destino e oferta. Corrigir ou contestar erro | Decisão registrada e nova revisão favorável |
| Suspensão confirmada | Registrar alcance, motivo, prazo informado e responsável. Consolidar evidências e acompanhar uma contestação por incidente quando aplicável. Não criar ou alternar contas para contornar a suspensão | Restrição levantada oficialmente ou encerramento definitivo documentado |
| Retorno do TikTok | Conferir imediatamente quais campanhas voltaram ao estado anterior. Reconciliar gasto e orçamento entre canais antes de aumentar a verba | Entrega e teto agregado conferidos pelo responsável |

### Implementação e teste do piloto

1. Criar no D1 tabelas de ofertas, vínculos de campanha e incidentes. Registrar origem, horário da última confirmação, conta ou anúncio afetado, responsável, prazo, protocolo e resolução. Deduplicar por plataforma, recurso, tipo e incidente aberto. Usar o histórico atual para a linha do tempo.
2. Usar o cron de dez minutos para sinais disponíveis e oferecer registro manual para avisos do Ads Manager. Manter as notificações nativas habilitadas. O intervalo do cron não garante detecção em dez minutos. No Telegram, enviar um alerta por transição, com oferta, impacto, responsável e link para a Central, sem documentos ou segredos.
3. Simular com dados fictícios uma suspensão, um erro de API, uma cobrança recusada e um retorno com campanhas reativadas. Verificar classificação, alertas sem duplicidade, ausência de troca automática de conta, bloqueio da sugestão de verba com dados incompletos e reconciliação na volta.
4. Medir o tempo entre primeiro sinal e alerta, entre alerta e atendimento e até a recuperação da aquisição. Registrar separadamente o tempo de revisão do TikTok. A validação real do segundo canal exige autorização de gasto e um teste controlado. Não prometer reposição integral do volume ou do custo por aquisição.

### Avaliação do estudo recebido

| Proposta | Decisão para a Central | Implementação |
| --- | --- | --- |
| Gerenciar pelo computador | Adotar | Atalhos para Business Center e Ads Manager. Prévia do perfil, anunciante e marca antes de abrir a ferramenta |
| Separar acessos por conta | Adotar | Membros e permissões do Business Center, vínculos por ID e auditoria por operador. Evitar troca acidental de anunciante |
| Antidetect, IP americano, GPS, WebRTC e verificadores de IP | Fora do fluxo TikTok | Esses sinais não comprovam que o anunciante pode comprar mídia nos EUA. Nenhuma compra de proxy prevista |
| E-mail americano, número temporário e idade escolhida para cadastro | Descartar | Usar identidade empresarial verificável e contatos reais. Conta de organização tem opções de acesso diferentes de uma conta pessoal |
| CAPTCHA ou pedido de verificação | Interromper a etapa | Registrar pendência e orientar o titular a concluir a verificação no canal oficial. Nunca guardar o código |
| Navegar, curtir e assistir a vídeos por 15–20 min | Descartar como requisito de Ads | A personalização do feed não comprova aprovação do anunciante nem disponibilidade de mercado. Não programar engajamento simulado |
| Preparação de três dias | Adotar como regra interna | Contar 72 h ativas pelo servidor. Mostrar separadamente prazo, verificações e aprovação |
| Vídeos editados no computador | Adotar | Registrar ID ou referência do criativo, idioma, destino e direitos comerciais da trilha. Usar o upload do Ads Manager. Não presumir vantagem de alcance do celular |

## O que mudou no código e como aproveitar

| Implementação local observada | Ajuste planejado |
| --- | --- |
| `public/app.js` adicionou **Ver histórico** no detalhe e nas listas, inclusive planos anteriores | Manter os mesmos pontos de entrada. Usar a chave composta de plataforma e ID em abrir, pausar, retomar e cancelar |
| `public/history.js` seleciona plano por ID numérico, carrega cinco sessões por vez e trata confirmações do Facebook | Compartilhar diálogo, seletor, atualização e paginação. Separar leitura e apresentação de sessões Facebook e eventos TikTok |
| `public/styles.css` já tem `.warm-log`, `.log-proof`, `.log-session` e versão móvel | Reutilizar estrutura, cores e comportamento expansível, com rótulos próprios |
| `agent/history.mjs` e `agent/navigation.mjs` registram navegação e no máximo uma imagem por sessão | Preservar no Facebook. TikTok usa evidência da API ou confirmação identificada do operador, sem capturas automáticas |
| `src/warmup.js` aceita paginação por `before` e preserva consulta antiga | Manter contrato do Facebook. Criar leitura paginada de eventos TikTok sem carregar todo o histórico no painel |
| `scripts/deploy-history.mjs` lê seis módulos de `868521f`, copia arquivos selecionados e pode reiniciar o agente | Reservar esse script para a entrega antiga. Validar e publicar a versão completa do Worker e dos assets. TikTok não exige atualizar o agente da VPS |

### Riscos a corrigir antes da expansão

1. **Credenciais de proxy.** `ACCOUNT_COLUMNS` devolve `a.proxy` na listagem e no detalhe. O formulário aceita usuário e senha no valor e a tabela exibe o texto inteiro. O agente recebe `plan.proxy` sem uso identificado. Tratar o valor completo como segredo, migrar para coluna cifrada com chave de campo própria, retornar somente um rótulo sem credenciais e remover o envio desnecessário ao agente. Distinguir manter, substituir e limpar na edição. Validar a migração antes de limpar o texto original. Não copiar credenciais para histórico, busca ou Telegram.
2. **Contagem do Facebook.** A paginação nova não alterou as duas rotinas que avançam o dia. A lista e o subtítulo ainda indicam 14 dias fixos. Corrigir o calendário em entrega separada, com um único cálculo de avanço, deduplicação de sessões e tratamento de erro. Preservar sessões e revisar planos em andamento antes de qualquer recálculo. Exibir o prazo efetivo ou “Sem plano”.
3. **Contadores da Meta.** `ad_linked`, `ad_problems` e o detalhe da conta consultam apenas `ad_accounts`. Escolher a consulta pela plataforma e sinalizar dados ainda não consultados. Impedir associação e bloqueio cruzados no servidor.

## Painel proposto

**Contas** — filtro Todas / Facebook / TikTok, com totais e seleção em lote limitados ao filtro. Em **Nova conta**, manter Facebook para compatibilidade e adicionar TikTok. Ao trocar a opção, limpar campos exclusivos da outra rede. Após salvar, plataforma fixa e código automático FB ou TT.

**Detalhe TikTok** — nome, @usuário, responsável, região do perfil, Business Center, anunciante, país de registro, moeda e fuso. Abaixo, cartão **Mercado da campanha** com país de destino, objetivo, posicionamento e botão **Verificar disponibilidade**. Permitir vários anunciantes por perfil e um alvo por plano. Ocultar Página, BM, Dolphin e duração de sessões.

**Aquecimento** — manter a navegação existente. No TikTok, mostrar horas completas, próxima verificação e ação pendente. Uma conta com 72 h e revisão pendente aparece em **Aguardando aprovação**, fora de Concluídos. O indicador de agente offline só afeta o Facebook.

**Ver histórico** — manter o seletor de planos e os quatro indicadores do resumo. Exemplo ilustrativo para um plano TikTok de 72 h com uma pendência.

| Tempo ativo | Verificações confirmadas | Pendências | Falhas técnicas |
| --- | --- | --- | --- |
| 72/72 h | 4 de 5 | 1 | 0 |

| Momento | Origem | Registro |
| --- | --- | --- |
| Segunda, 10h | API TikTok | Estados Unidos disponível para o anunciante e objetivo selecionados |
| Segunda, 10h | Central | Preparação iniciada. Primeira liberação possível na quinta, às 10h |
| Terça, 14h | Operador identificado | Faturamento conferido no Business Center |
| Quinta, 10h | API TikTok | Anunciante em análise. Prazo interno cumprido |

Mostrar origem e horário em cada linha. Calcular o resumo sobre o plano completo, mesmo ao exibir só a primeira página. Um acesso a uma URL, uma resposta HTTP 200 ou uma captura isolada não confirma a aprovação. Não gerar um novo evento a cada consulta sem mudança.

## Fluxo e regras de negócio

1. **Cadastro e vínculo.** Criar rascunho local. Oferecer vincular perfil existente ou criar Conta de organização pelo Business Center elegível. Importar ou criar o anunciante separadamente. Confirmar o vínculo de veiculação. Só habilitar criação pela API após verificar permissões, limites e documentos do titular. Conciliar respostas incertas antes de repetir uma criação.
2. **Mercado.** Conferir disponibilidade por anunciante e configuração. Exibir disponível, indisponível ou não confirmado. Uma falha técnica fica em não confirmado. Sem API habilitada, aceitar conferência rastreável no Ads Manager. Uma negativa oficial vigente exige nova verificação oficial. Validar o mercado antes de iniciar o plano destinado aos EUA é uma regra operacional proposta.
3. **Dia 1, de 0 até 24 h.** Conferir titular, acesso, identidade de veiculação e pedidos de verificação empresarial. Registrar responsável e prazo indicado pela plataforma, se houver.
4. **Dia 2, de 24 até 48 h.** Conferir vínculo, faturamento, permissões e anunciante selecionado. Avisar de pendências no Telegram.
5. **Dia 3, de 48 até 72 h.** Revisar criativo, direitos do áudio, página de destino e eventos de conversão quando aplicáveis. Permitir adiantar tarefas sem reduzir o prazo.
6. **Após 72 h.** Revalidar acesso, mercado e situação oficial do anunciante. Exigir checklist completo e evidência atual para marcar pronta. Em análise, aguardar. Se aprovado mais tarde, concluir sem reiniciar. Não publicar campanha ou alterar orçamento. A Central só controla seu próprio status.

Calcular `tempo_ativo = (paused_at ?? agora) - started_at - paused_ms` em UTC. A pausa congela o relógio. Retomar soma a pausa uma vez. O cron atual roda a cada dez minutos e pode concluir após a marca de 72 h. Cancelamento, bloqueio ou perda de acesso impedem a promoção. Troca de anunciante, mercado, objetivo ou posicionamento invalida as verificações correspondentes. Ignorar respostas atrasadas de uma configuração anterior.

## Entregas técnicas

### 1. Base compartilhada e compatibilidade

- Adicionar `accounts.platform` em `0005_platform.sql`, padrão `facebook`, restrição de valores e índice por plataforma e status. Não renomear `fb_pass`, usado na cifra. Isolar a proteção das credenciais de proxy em migração própria.
- Em `src/index.js`, validar criação, atualização, ações individuais e lote. Restringir rotas do Dolphin, vínculos Meta e fila de `src/warmup.js` ao Facebook. Proteger também o bloqueio automático em `src/monitor.js`. Preservar os dados e planos existentes.
- No frontend, normalizar os planos em um modelo de leitura comum com `platform`, `id`, `account_id`, `status`, prazo e motivo. Não passar IDs compostos por `Number()`. Resolver a rota por plataforma e manter o ID numérico local. Tratar falha parcial de uma rede sem ocultar a outra.

### 2. Piloto com criação assistida e histórico

- Criar tabelas TikTok para perfis, conexões, anunciantes, vínculos, planos, verificações e eventos. IDs externos como texto. Índice único parcial de plano aberto por perfil, incluindo pausado e aguardando aprovação. Índice de eventos por plano e ID decrescente.
- Em `src/tiktok/routes.js` e `src/tiktok/readiness.js`, criar rotas sob Cloudflare Access. Operador e horário vêm do servidor. Atualizar plano, status, histórico e fila de alertas em transação condicional. Impedir liberação antecipada inclusive pelo cadastro e ações em massa.
- Separar em `public/history.js` a estrutura compartilhada e dois renderizadores. Manter `readEvents` e `summarizeVisits` para Facebook. Usar origem, resultado, motivo e referência do recurso para TikTok. Exibir data completa e fuso. Não armazenar respostas integrais ou códigos de acesso.

| Rota proposta | Comportamento |
| --- | --- |
| `POST /api/tiktok/market-checks` | Consultar o mercado ou registrar conferência manual identificada. Vincular ao anunciante, destino, objetivo e posicionamento |
| `GET /api/tiktok/plans` | Listar planos com progresso, próxima ação e pendência |
| `POST /api/tiktok/plans` e `/batch` | Iniciar plano individual ou lote idempotente. Informar recusas por conta |
| `POST /api/tiktok/plans/:id/checks` | Registrar conferência manual autorizada sem permitir forjar uma resposta da API |
| `POST /api/tiktok/plans/:id/{pause,resume,cancel}` | Validar transição e versão do plano |
| `GET /api/tiktok/plans/:id/events?limit=5&before=...` | Retornar plano, resumo global, eventos e próximo cursor. Filtrar pelo plano em todas as páginas |

### 3. Integração oficial e monitoramento

- Em `src/tiktok/client.js`, implementar autorização oficial, estado OAuth descartável, tokens cifrados, listagem de anunciantes e detalhes. Validar no piloto quais campos e permissões estão disponíveis. Consultar `/tool/region/` para o anunciante, posicionamento e objetivo, incluindo outros parâmetros aplicáveis. Não inferir disponibilidade apenas por localizar o código US no catálogo geral.
- Em `src/tiktok/monitor.js`, usar o cron do Worker com execução independente da Meta. Consultar itens pendentes, aplicar espera progressiva em erros transitórios e revalidar ao concluir. Guardar último sucesso e última tentativa separadamente. Alertar mudanças, vencimentos e perda de autorização com plataforma e código. Deduplicar por plano, tipo e versão da transição.
- Habilitar criação externa separadamente por operação permitida. Exigir ação explícita do operador, gravar chave de idempotência e resultado. Sincronização periódica não cria ativos.

## Validação e publicação

**Base local** — 44 testes passaram em 15/12/2026. Eles cobrem também histórico e navegação do Facebook. As funcionalidades TikTok deste documento ainda precisam ser implementadas e testadas.

| Teste de aceite | Resultado esperado |
| --- | --- |
| Facebook e TikTok com plano de mesmo ID, troca rápida no diálogo | Eventos, ações e respostas tardias nunca se misturam |
| Plano com 11 eventos, atualizações e navegação móvel | Páginas de 5, 5 e 1 sem repetição. Resumo global estável |
| Mercado disponível, indisponível, resposta incompleta e troca de objetivo | Cada resultado tem origem e validade próprias. Erro não vira negativa nem aprovação |
| 71h59min59s, pausa de 6 h, cron repetido e revisão pendente | Sem liberação precoce ou duplicada. Pausa estende o prazo em 6 h |
| Aprovação às 80 h ou revogação de acesso durante consulta | Conclusão somente enquanto todos os requisitos continuam válidos |
| Dados de teste com credenciais e edição sem alteração do segredo | Listagem, agente, logs e Telegram sem segredo. Edição preserva o valor cifrado |
| Migração com histórico legado, lote misto e agente desligado | Histórico Facebook legível. TikTok independente da VPS. Nenhum vínculo cruzado |

Antes de publicar, versionar todos os módulos necessários, inclusive os novos arquivos de histórico. Validar migrações no D1 local, executar a suíte e conferir o pacote completo com `wrangler deploy --dry-run`. Publicar proteções antes de habilitar o primeiro perfil TikTok. Em caso de falha, desativar a funcionalidade mantendo o isolamento entre redes. Não executar o deploy antigo para reverter.

## Referências

- [Efeitos da suspensão e retorno dos anúncios](https://ads.tiktok.com/resources/help/article/account-suspensions) e [orientações para contestação](https://ads.tiktok.com/resources/help/article/how-to-troubleshoot-a-suspended-ad-account-on-tiktok?lang=en)
- [Falhas de pagamento e métodos adicionais](https://ads.tiktok.com/resources/help/article/check-for-failed-payments?lang=en)

- [Mercados por país de registro](https://ads.tiktok.com/resources/help/article/placements-available-locations) e [segmentação por localização](https://ads.tiktok.com/resources/help/article/location-targeting?lang=pt)
- [SDK oficial para consultar locais disponíveis](https://github.com/tiktok/tiktok-business-api-sdk/blob/main/java_sdk/docs/ToolApi.md)
- [Criação de Conta de organização](https://ads.tiktok.com/resources/help/article/how-to-create-an-organization-account-in-business-center?lang=pt) e [recursos indisponíveis](https://ads.tiktok.com/resources/help/article/list-of-unavailable-features-for-organization-accounts)
- [Criação de anunciantes](https://ads.tiktok.com/resources/help/article/create-ad-accounts-in-business-center?lang=pt) e [verificação empresarial](https://ads.tiktok.com/resources/help/article/about-mandatory-business-verification-for-businesses)
- [Política de anunciantes](https://ads.tiktok.com/resources/help/article/actor-policy?lang=en) e [análise de contas](https://ads.tiktok.com/resources/help/article/account-approval-faq)
- [Upload no Ads Manager](https://ads.tiktok.com/resources/help/article/ad-set-up) e [música comercial](https://ads.tiktok.com/resources/help/article/commercial-music-library?lang=en)
- [OWASP sobre dados a excluir dos logs](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
