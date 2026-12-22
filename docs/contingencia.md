# Preparação de contas

No painel atual, cadastre a conta em **Contas → Nova conta** e escolha a plataforma. O país de registro é opcional. A entrega ao gestor é um registro interno e preserva o histórico. A Central não envia credenciais.

No Facebook, acompanhe o plano em **Aquecimento**. Ao concluir, a conta muda sozinha para **Pronta para criar BM**, na Central e no AdsPower. Confira o histórico, crie o BM e altere o status para **Pronta para entrega**.

Em ambas as plataformas, o campo **Proxy** fica em **Operação**. Para editar um perfil existente, abra a conta e escolha **Adicionar proxy** ou **Alterar proxy**. Deixar o campo em branco mantém o valor anterior. Para excluir, marque **Remover proxy** e salve. A Central só envia a alteração ao Dolphin se houver um perfil vinculado.

A Central reserva cada combinação de endereço e porta para uma única conta, inclusive entre Facebook e TikTok. Alterar o protocolo, o usuário ou a senha mantém a mesma reserva. Se o proxy já estiver cadastrado, o aviso indica o código da conta que o utiliza. Para liberar o endereço, remova ou substitua o proxy na conta original e salve. A verificação considera os cadastros da Central e não consulta o IP de saída.

No TikTok, basta informar o nome do perfil. Com o Dolphin conectado e a criação automática ativa, deixe **Perfil do navegador** em branco. O navegador recebe a identificação **TikTok · Sem usuário** ou **TikTok · Com usuário**, conforme o @ informado. A Central cria o perfil de navegador. A criação da conta na rede social fica com o operador.

Use **Adicionar usuário** para registrar o @ mais tarde no mesmo perfil. Se a atualização da identificação falhar, use **Sincronizar identificação**. A indicação descreve o cadastro na Central e não confirma que há uma sessão aberta no TikTok. Preencha **Perfil do navegador** apenas para anotar uma referência manual sem criar ou alterar perfis no Dolphin.

Confira o acesso e inicie o prazo de 72 horas. As atividades são manuais. Ao final do prazo, confirme o acesso, os dados de faturamento e a aprovação. Se houver token conectado, é necessária uma leitura recente da API após o prazo.

Para publicar, execute `npm run deploy:central`. A migração 0008 cria o índice exclusivo de proxies. O Worker também confere os registros antigos enquanto o agendamento preenche o índice, sem apagar vínculos existentes.

---

## Arquivo do piloto anterior de contingência

As instruções abaixo são históricas. A tela de ofertas e os alertas de campanha foram retirados da operação atual.

A aba **Contingência** acompanha a cobertura da mesma oferta nos Estados Unidos por Facebook e TikTok. A Central registra verificações, gastos e incidentes. Nenhuma ação publica campanhas, troca contas suspensas, redistribui verba ou envia recursos à plataforma.

## Operação

1. Em **Contas → Nova conta**, escolha a plataforma. Para TikTok, informe o perfil e um anunciante já autorizado no Business Center. O cadastro é local. Use o ID completo do anunciante, tratado como texto.
2. No detalhe do TikTok, confira o objetivo, o posicionamento TikTok e a disponibilidade dos EUA no Ads Manager. Registre **Conferir requisitos** e inicie as 72 horas. O tempo pausado fica de fora. Ao final, registre nova conferência. Se houver integração, aguarde também uma consulta positiva após o prazo. Uma suspensão ou restrição encerra o ciclo.
3. Opcionalmente, use **Conectar token** com acesso autorizado a `advertiser/info`. A Central armazena o token cifrado e consulta a situação do anunciante. Mercado, vínculo, saúde, limites, orçamento, testes e entrega de campanha precisam de confirmação humana. Indisponibilidade da consulta não equivale a suspensão.
4. Em **Contingência → Nova oferta**, defina responsável, substituto, domínio, conversão, dependências, fuso e teto agregado. Vincule até uma campanha de cada canal. Só marque o teste após confirmar aprovação, entrega e rastreamento. Diferencie campanha testada e efetivamente em veiculação.
5. Use **Registrar incidente** para anotar o problema em um canal ou em ambos. Em **Atender**, registre o andamento, o protocolo e o prazo. O encerramento de problemas de entrega invalida o teste afetado e a conferência diária dos gastos. Confira se campanhas anteriores voltaram a veicular antes de alterar qualquer orçamento.
6. Em **Conferir gastos**, informe valores na mesma moeda, separados por oferta. O saldo corresponde ao teto menos gasto e valor ainda comprometido, limitado a zero. A participação por canal exige sete dias completos comparáveis, encerrados ontem no fuso da oferta. Dados insuficientes não são tratados como zero.

## Critérios internos do piloto

- Validade do teste de campanha de sete dias. Trocar campanha, destino, conversão ou vínculo exige um novo teste.
- Validade do saldo diário de vinte minutos ou até a mudança de dia, o que ocorrer primeiro. Leitura de conta integrada acima de vinte minutos também exige nova conferência.
- Alerta em 90% do teto ou da cota informados. O limiar de cobrança automática é acompanhado separadamente.
- O cron de dez minutos consulta até doze perfis TikTok conectados por execução, priorizando verificações mais antigas. Reavaliar esse limite antes de ampliar o piloto. O Telegram segue as configurações existentes. O monitor compara estados em cada execução. Mudanças intermediárias podem constar só no histórico. A entrega de mensagens não é garantida. Conferir falhas em **Integrações**.
- O histórico mantém autor e horário. Não incluir tokens, documentos ou dados bancários nos campos livres. A credencial do proxy deixou de ser retornada ao painel. Na edição, deixar em branco preserva o valor e marcar remoção limpa o cadastro.

## Publicação e verificação

Usar Node 22.13 ou mais recente com `node:sqlite` para os testes. Executar `npm test` e `node scripts/deploy-history.mjs --dry-run`. O modo de simulação não publica nem reinicia a VPS.

Antes de publicar, conferir as migrações pendentes e preservar a chave de criptografia já configurada. Aplicar as migrações D1 até `0006_proxy_secret.sql` antes da nova versão do Worker. Usar a publicação do Worker com os assets atuais. A integração TikTok não exige alteração do agente.

Após a publicação, a rotina agendada cifra até vinte proxies legados por execução, confere a decifragem e só então limpa o valor antigo se ele não tiver sido alterado. Não retornar para versões que só leem o campo antigo ou que tratam todas as contas como Facebook.

Validar o piloto com um anunciante autorizado, o Telegram de teste e um incidente simulado. Confirmar no Ads Manager a situação da conta e o destino nos EUA. O teste de entrega real de mídia exige orçamento aprovado separadamente.
