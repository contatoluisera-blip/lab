# Campanhas na Meta e teste grátis com oferta de 10 minutos

Plano de 30/12/2026.

**Estado em 30/12/2026:** a página `/teste` está construída (formulário, prompt, imagem, download, oferta, conta e pagamento) e foi testada num ambiente simulado, com provedores, banco e pagamento falsos. **Ainda não está no ar, os cupons foram criados na Stripe em 30/12/2026 e nenhum anúncio foi publicado.** A oferta da aula e dos kits passou de 50% para 30% no código, e a aula ganhou uma versão sem a fala dos 50% (`Aula_Creator_Lab_v4.mp4`, no SSD).

Custos e margens vêm de `docs/custos-plataforma.md` e `docs/estrategia-email-base.md`.

## 1. O caminho da pessoa

| # | Etapa | O que ela vê | O que registramos |
|---|---|---|---|
| 1 | Anúncio | Um dos criativos, com link para `/teste` | Campanha, conjunto, anúncio e posicionamento (UTM) |
| 2 | Página `/teste` | Promessa, exemplo de resultado e formulário | Visita |
| 3 | Formulário | Dados e aceite | Lead |
| 4 | Ferramenta única | Escreve uma ideia ou envia um desenho/foto → recebe o prompt → recebe a imagem | Prompt pronto, imagem pronta |
| 5 | Resultado | Vê e baixa a imagem, copia o prompt | Teste concluído, download |
| 6 | Oferta | Pop-up sobre o resultado: 50% por 3 meses, com o relógio de 10 minutos | Oferta vista (o relógio começa aqui) |
| 7 | Conta | Escolhe o plano e cria a senha (nome e e-mail já preenchidos), ou entra se já tem conta | Cadastro |
| 8 | Pagamento | Checkout da Stripe com o desconto aplicado | Início do pagamento, compra |
| 9 | Dentro do app | Painel, com a imagem do teste já no histórico | Ativação |

**A aula em vídeo não aparece em nenhum ponto deste caminho.** Quem chega pelo anúncio é um público diferente de quem recebe o link da aula. São duas entradas separadas, sem link de uma para a outra.

**A promessa da página é o teste grátis.** O formulário libera o teste. A condição de 50% só aparece no pop-up, depois do resultado: nem o anúncio nem a página falam dela antes.

**Por que a tela de login vem depois da oferta:** a pessoa cria a conta quando já decidiu comprar. Pedir senha antes do resultado colocaria uma barreira no momento de maior curiosidade.

**Quem não compra em 10 minutos:** a condição encerra, a tela mostra os planos no preço normal e a imagem continua disponível para baixar por 7 dias. A mesma pessoa não recebe a oferta de novo.

## 2. O que já existe e vamos aproveitar

| Peça | Onde está | Uso no teste |
|---|---|---|
| Padrão de direção do Gerador de Prompts | `src/lib/server/prompts/standard.ts` | Mesma qualidade de prompt do app |
| Envio para o provedor de imagem | `src/lib/server/generation/kie.ts` | Mesmas funções, com fila própria |
| Filtro de conteúdo proibido | `src/lib/server/generation/moderation.ts` | Igual |
| Registro único de leads, com origem | `src/lib/server/leads.ts` e `/admin/leads` | Os leads do teste entram na mesma lista |
| Pixel, GA4, GTM e API de Conversões | `Tracking.tsx`, `tracking.ts`, `meta.ts` | Base da medição |
| Desconto de 50% em 3 cobranças | `AULA_OFFER` em `planConfig.ts` | Mesmo mecanismo, com cupom próprio |
| Ativação do plano após o pagamento | webhook e `/api/stripe/confirm` | Funciona sem alteração |
| Login que devolve a pessoa à página de origem | `/login?next=/teste/oferta` | Funciona sem alteração |

## 3. O que descobri e que muda o plano

1. **Hoje não existe teste grátis para quem não assina.** O "primeiro uso grátis" do app só vale para quem já tem plano. Uma conta sem plano é enviada para `/paywall`. O vídeo 4, que diz "testar gratuitamente", **só pode ir ao ar depois que `/teste` estiver funcionando**.
2. **A mesma condição existe hoje na aula, sem prazo.** `/aula` e `/kit` oferecem 50% por 3 meses a qualquer momento, e um e-mail lembra a pessoa 2 dias depois. **Decidido em 30/12/2026:** a aula continua por poucos dias, agora com 30%. Os kits usam a mesma oferta e o mesmo cupom, então também passaram para 30%. Os 50% ficam só no teste.
3. **A Stripe não fecha um pagamento em 10 minutos sozinha.** O prazo mínimo de um checkout é 30 minutos. O controle dos 10 minutos precisa ser do nosso servidor.
4. **Conta sem plano que entra pelo login comum cai no preço cheio.** Dentro do prazo, o link de login precisa levar de volta para `/teste/oferta`.
5. **A política de privacidade não cita cookies, Pixel, Meta nem o uso de IA de terceiros.** Precisa ser atualizada antes de captar leads com anúncio.

## 4. Ambiente paralelo, sem tocar no que existe

**Recomendação:** pastas novas no mesmo projeto, com dados separados e um botão de desligar. Um site separado isolaria mais, mas perderia o login, a origem do anúncio e o cookie do Pixel na passagem entre endereços.

| Parte | Novo |
|---|---|
| Páginas | `src/app/teste/` (entrada, ferramenta, oferta) |
| Rotas | `src/app/api/teste/` (cadastro, prompt, imagem, status, oferta, checkout, vincular) |
| Regras do servidor | `src/lib/server/teste/` |
| Banco | `teste_sessoes`, `teste_jobs`, `teste_limites` (o navegador não acessa; só o servidor) |
| Arquivos | `teste-inputs/` e `teste-outputs/`, apagados depois de 7 dias |
| Botão de desligar | Variável `TESTE_ATIVO`: desligada, a página convida para os planos |

**Proteções para quem já paga:**
- O provedor de imagem aceita 20 pedidos a cada 10 segundos e o app usa até 16. O teste fica limitado aos 4 que sobram, em fila própria. Se os anúncios trouxerem muita gente, a espera fica no teste.
- O checkout do teste é uma rota nova. A rota atual, o webhook, os planos e os créditos não mudam.
- O trabalho é feito em um branch, com prévia para você aprovar antes de ir ao ar.

**Únicos ajustes em arquivos atuais:** a origem `teste` na lista de leads e o texto da política de privacidade. Encerrar a oferta da aula é uma mudança à parte, feita quando você der a data.

## 5. A ferramenta do teste (prompt + imagem)

- **Duas entradas:** "Tenho uma ideia" (texto) e "Tenho um desenho ou foto" (imagem + poucas palavras). A segunda repete o que o vídeo 4 mostra.
- **Uma tela só:** o prompt aparece sendo escrito e a imagem é gerada em seguida, sem outro clique. A pessoa vê as duas ferramentas trabalhando.
- **Sem escolhas técnicas:** modelo e resolução fixos, com 3 formatos (vertical, quadrado e horizontal).
- **Modelo sugerido:** Nano Banana 2 em 2K, o mesmo mostrado nos vídeos.
- **1 teste por pessoa.** Falha técnica não conta como uso.

**Custo por teste**

| Configuração | Prompt | Imagem | Total |
|---|---|---|---|
| Nano Banana 2, 2K (sugerido) | R$ 0,46 | R$ 0,34 | **R$ 0,80** |
| Nano Banana 2.1, 2K | R$ 0,46 | R$ 0,17 | R$ 0,63 |

Mil testes custam cerca de R$ 800. Precisamos de um **teto diário**: ao atingir, a página avisa que as vagas do dia acabaram e guarda o contato.

**Contra abuso:** verificação antirrobô no formulário, limite por e-mail, telefone, aparelho e rede, filtro de conteúdo e aceite dos termos de geração.

## 6. Formulário

| Campo | Obrigatório | Para quê |
|---|---|---|
| Nome | Sim | Conta e e-mails |
| E-mail | Sim | Conta, limite de 1 teste, recuperação |
| WhatsApp | Opcional no início | Contato comercial |
| O que você faz (criador, freelancer, agência, empresa, começando agora) | Sim, 1 toque | Saber qual público compra |
| O que mais trava você (tempo, custo de ferramentas, qualidade, não sei usar IA) | Sim, 1 toque | Escolher a mensagem da oferta e dos próximos anúncios |
| Aceite dos termos e da privacidade | Sim | LGPD e termos de geração |
| Aceite para receber novidades | Separado e opcional | E-mails de marketing |

A resposta sobre o que trava a pessoa diz qual ângulo dos criativos merece mais verba.

## 7. A oferta de 10 minutos

**Condição:** 50% nas 3 primeiras mensalidades e depois o preço normal. Só no plano mensal.

| Plano | 3 primeiros meses | Depois | Margem por mês com desconto (pior caso) | Margem por mês com desconto (realista) |
|---|---|---|---|---|
| Start | R$ 33,50 | R$ 67 | R$ 18,37 (55%) | R$ 26,97 |
| Pro | R$ 58,50 | R$ 117 | R$ 22,28 (38%) | R$ 43,78 |
| Elite | R$ 98,50 | R$ 197 | R$ 27,18 (28%) | R$ 70,18 |

Nenhum plano dá prejuízo antes da verba de anúncio. Pro e Elite ficam abaixo da margem mínima de 40% no pior caso que o estudo de e-mail recomendava. Como dura só 3 meses, considero aceitável para um teste.

**Como o prazo funciona de verdade:**
- O servidor grava o início quando a oferta aparece. Atualizar a página, trocar de aparelho ou mudar o relógio do computador não reinicia.
- O desconto só é aplicado a quem abre o pagamento antes do fim. Quem abriu a tempo tem os 30 minutos mínimos da Stripe para digitar o cartão, e a tela avisa isso.
- Cupom próprio, `TESTE50_MENSAL`, sem código para digitar, preso aos três planos. Assim as vendas do teste não se misturam com as da aula.
- Pagamento só no cartão, porque o boleto leva dias.
- A tela mostra o valor de agora, o valor depois do terceiro mês, a data da mudança e como cancelar.

## 8. Campanhas na Meta

### 8.1 Primeira rodada: descobrir qual mensagem vende

Uma campanha com o mesmo público amplo (Brasil, 21+) e três conjuntos, um por mensagem:

| Conjunto | Pergunta que ele responde | Criativos |
|---|---|---|
| TEMPO | A dor de tempo e de muitas ferramentas atrai? | 1 Desenho · 2A com locução · 2C com locução |
| PRODUTO | Ver a ferramenta funcionando atrai? | 2B com locução · 4 curto com filtro |
| PROVA | Ver resultados reais atrai? | 3 Mídias |

O 2B e o 4 mostram exatamente o que a pessoa vai testar, então são os que mais combinam com `/teste`.

**Ficam para a segunda rodada:** versões sem locução contra versões com locução, e o vídeo 4 completo contra o curto. Colocar tudo de uma vez divide a verba e nenhum anúncio junta dados suficientes. O 2A do site não entra em anúncio.

### 8.2 Objetivo e verba

- **Evento para otimizar:** começar por **teste concluído**, que mostra interesse real. Se vierem menos de 50 por semana em cada conjunto, usar o lead. Só otimizar para compra quando houver volume.
- **Referência do mercado:** cerca de 50 eventos por semana em cada conjunto. Conta da verba diária: `custo por evento × 50 ÷ 7`. Com um custo de R$ 8, são cerca de R$ 57 por dia em cada conjunto. **O R$ 8 é um exemplo**, não uma previsão.
- **Se a verba total for menor que R$ 100 por dia:** um conjunto só, com os seis criativos.
- **Imposto:** em 2026 a Meta cobra cerca de 12,15% por cima da verba. Em 2027 os tributos mudam, então o percentual precisa ser conferido na conta antes de fechar o orçamento.

### 8.3 Quanto dá para pagar por cliente

Margem acumulada de quem entra pela oferta. O cenário realista é uma estimativa minha: a pessoa gasta 60% dos créditos, a R$ 0,04 cada, já com a taxa do cartão e sem os custos fixos:

| Plano | Em 3 meses | Em 6 meses |
|---|---|---|
| Start | R$ 81 | R$ 258 |
| Pro | R$ 131 | R$ 431 |
| Elite | R$ 211 | R$ 705 |

**Meta inicial sugerida:** custo por cliente de até R$ 130, que se paga em 3 meses no Pro. Até R$ 250 ainda se paga em 6 meses, se a pessoa continuar depois que o desconto acaba. Por isso o cancelamento no **quarto mês** é o número mais importante para acompanhar.

### 8.4 Regras de decisão

| Situação | Ação |
|---|---|
| Menos de 3 dias ou verba menor que 2 vezes o custo alvo por cliente | Não mexer |
| Muitos cliques e poucos leads | Problema na página, não no anúncio |
| Muitos leads e poucos testes concluídos | Problema na ferramenta ou na espera |
| Muitos testes e poucas compras | Problema na oferta |
| Um conjunto com custo por teste 50% acima da média por 3 dias | Pausar |
| Um conjunto dentro da meta por 3 dias | Aumentar a verba em até 20% por vez |

### 8.5 Nomes e links

- Campanha: `CL_TESTE_2027-01_R1`
- Conjunto: `TEMPO_BR_21+_AMPLO`
- Anúncio: `1-desenho_voz_36s_v1`
- Link: `/teste?utm_source=meta&utm_medium=pago&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adset.name}}`

O site já guarda esses campos e os leva até a venda na Stripe.

## 9. Automação das campanhas

A Meta lançou em 2026 um conector oficial, ainda em beta, que permite a uma IA criar e editar campanhas, conjuntos e anúncios e ler resultados.

| Etapa | O que faz | Quem decide |
|---|---|---|
| 1. Ficha da campanha | Um arquivo descreve campanha, conjuntos, criativos, textos, links e verba | Você aprova a ficha |
| 2. Criação | O Claude cria tudo na conta a partir da ficha, **sempre pausado** | Você confere e ativa |
| 3. Relatório diário | Junta gasto da Meta com leads, testes e vendas do site, por criativo | Automático |
| 4. Recomendação | Aplica as regras da seção 8.4 e sugere pausar, manter ou aumentar | Você aprova |
| 5. Próxima rodada | Usa o ângulo vencedor para propor novos criativos | Você aprova |

**Travas:** limite de gasto na conta de anúncios, nada ativado sem a sua aprovação e nenhuma mudança de verba automática nas primeiras rodadas.

**A confirmar quando conectar:** se o conector envia vídeos ou se eles precisam ser subidos à mão, e se a sua conta já tem acesso ao beta. Se não tiver, a mesma ficha serve para montar as campanhas pelo Gerenciador.

## 10. Medição

| Momento | Evento | Situação |
|---|---|---|
| Entrou em `/teste` | `ViewContent` | Criar |
| Enviou o formulário | `Lead` | Criar, no navegador e no servidor |
| Imagem pronta | `TesteConcluido` (personalizado) | Criar |
| Viu a oferta | `OfertaVista` (personalizado) | Criar |
| Abriu o pagamento | `InitiateCheckout` | Já existe no app; repetir no teste |
| Comprou | `Purchase` | Já existe |

Os eventos só são enviados com o aceite de cookies, então a Meta verá menos conversões do que as reais. **O painel do site é a fonte da verdade.** Proponho uma tela no admin com o funil completo por criativo: visita, lead, teste, oferta, compra, custo e cancelamento.

## 11. Decisões que preciso de você

| # | Decisão | Minha recomendação |
|---|---|---|
| 1 | ~~Oferta da aula~~ | Decidido: 30% na aula. Os kits seguem o mesmo cupom |
| 2 | Verba da primeira rodada | R$ 150 a 180 por dia por 7 dias, com três conjuntos; ou um conjunto só, se for menos |
| 3 | Teto diário de custo do teste | R$ 80 por dia, cerca de 100 testes |
| 4 | WhatsApp obrigatório? | Opcional na primeira rodada |
| 5 | Aceitar foto de pessoas no teste? | Sim, com aceite de que a pessoa tem direito de usar a imagem |
| 6 | Imagem com marca d'água? | Não. A qualidade do arquivo é o argumento de venda |
| 7 | Quem não comprou recebe e-mail? | Sim: um com a imagem e outro com uma aula, sem repetir a oferta |

## 12. Ordem de execução

**Fase 1 · Base**
- [ ] Fechar as decisões da seção 11.
- [x] Atualizar a política de privacidade (texto pronto, falta a sua revisão).
- [ ] Conferir no Gerenciador: conta de anúncios, forma de pagamento, domínio verificado e limite de gasto.
- [ ] Confirmar que o Pixel e a API de Conversões estão recebendo eventos em produção.

**Fase 2 · Teste grátis**
- [x] Página `/teste` com formulário e registro do lead.
- [x] Página de chegada visual: parede de imagens, resultados passando, antes e depois, conta de tempo e dinheiro. Imagens em `public/media/teste`, lista em `src/app/teste/Visual.tsx`.
- [x] Ferramenta única de prompt e imagem, com fila própria, limites e teto diário.
- [x] Resultado com download.

**Fase 3 · Oferta**
- [x] Relógio de 10 minutos no servidor e tela da oferta.
- [x] Cupom `TESTE50_MENSAL` criado na Stripe em 30/12/2026.
- [ ] Ligar `TESTE_ATIVO=1` na Netlify. `TESTE_MAX_DIA` muda o teto de 100 testes por dia.
- [x] Conta, login e checkout próprios do teste.
- [x] Levar a imagem do teste para o histórico de quem assinou.

**Fase 4 · Medição**
- [x] Leads do teste no `/admin/leads`: respostas, campanha, anúncio, etapa em que a pessoa parou e plano assinado (também no CSV).
- [x] Um teste por pessoa: barra quem já tem conta, variações do mesmo e-mail, e-mail descartável, WhatsApp repetido e mais de 3 cadastros por dia no mesmo aparelho e rede (`src/lib/server/teste/pessoa.ts`).
- [ ] Painel do funil por criativo no admin. Os eventos da seção 10 já estão na página.
- [ ] Verificação antirrobô no formulário. Hoje a proteção é o campo invisível, os limites por e-mail, WhatsApp, aparelho e rede, e o teto diário.
- [ ] Teste completo, do anúncio à compra, em celular Android e iPhone, dentro do navegador do Instagram.

**Fase 5 · Campanhas**
- [ ] Textos, títulos e botões de cada anúncio.
- [ ] Conferir se textos e legendas dos vídeos não ficam cobertos pelos botões do Reels e dos Stories.
- [ ] Capas e versões 4:5 para o feed, se necessário.
- [ ] Conectar a conta de anúncios (você faz o login) e criar a rodada 1, pausada.
- [ ] Publicar a aula, os kits e o e-mail de lembrete com 30%: os cupons `AULA30_*` já existem. A página da aula fica guardada e sem divulgação; trocar o vídeo no Panda só é preciso se ela voltar a receber gente, porque o vídeo atual fala em 50%.
- [ ] Você confere e ativa.

**Fase 6 · Rotina**
- [ ] Relatório diário e recomendações.
- [ ] Rodada 2: com e sem locução, curto e completo, novos ganchos do ângulo vencedor.

**Não ativar os anúncios antes do fim da fase 4**, porque o vídeo 4 promete o teste e porque sem medição a verba da primeira rodada não ensina nada.

## 13. Riscos

| Risco | Como tratar |
|---|---|
| Muita gente testando e pouca comprando | Teto diário de custo e botão de desligar |
| Pessoa cria vários e-mails para repetir | Limites por telefone, aparelho e rede; não dá para eliminar totalmente |
| Demora na geração faz a pessoa sair | Mostrar o prompt sendo escrito e enviar a imagem também por e-mail |
| Cancelamento quando o desconto acaba | Avisar antes da mudança de valor e trabalhar a ativação nos 3 primeiros meses |
| Uso de imagem de terceiros ou conteúdo proibido | Aceite, filtro atual e registro dos bloqueios |
| Rótulo de IA nos anúncios | A Meta pode exibir "Informações de IA". Conferir a regra na hora de subir |

## Fontes

- Stripe, prazo do checkout: <https://docs.stripe.com/payments/checkout/managing-limited-inventory>
- Meta, conector oficial: <https://developers.facebook.com/documentation/ads-commerce/ads-ai-connectors/ads-mcp-server/ads-mcp-server-overview> e <https://www.facebook.com/business/news/meta-ads-ai-connectors>
- Referência de 50 eventos por semana (análise de mercado): <https://ppc.land/meta-says-ad-sets-under-50-weekly-conversions-cost-28-more-per-purchase/>
- Impostos em anúncios: <https://tecnoblog.net/noticias/meta-decide-repassar-os-custos-com-impostos-no-brasil-para-os-anunciantes/> e <https://sea-ads.com.br/blog/impostos-anuncios-meta-google/>
- Rótulo de IA: <https://about.fb.com/br/news/2025/02/aumentando-a-transparencia-da-ia-generativa-nos-produtos-de-anuncios-da-meta/>
