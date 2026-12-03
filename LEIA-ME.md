# Sala da Família

Sala de voz e tela só da família. Abre o programa e já está na sala. Sem link, sem reunião, sem autorização.

## Recursos

- Entra direto na sala. O nome é pedido só na primeira vez (cada pessoa usa um nome diferente).
- Lista de quem está na sala, com aviso de quem está falando, quem está mudo e quem compartilha tela.
- Voz sempre ligada, com botão para desligar o microfone.
- Compartilhar a tela inteira, escolhendo o monitor. As telas se dividem sozinhas: 1 ocupa tudo, 2 dividem ao meio, 3 em terços, 4 ou mais viram quadradinhos. Botão "Tela cheia" (ou dois cliques) em cada uma. A própria tela não aparece para quem compartilha.
- Placar de WIN e LOSS (brincadeira): botões "+ WIN", "+ LOSS" e "Desfazer". Ranking com medalhas, saldo e quem está online, em "Hoje" (zera sozinho na virada do dia) ou "Total". Cada PC guarda o próprio placar, então ele continua depois de fechar o programa. Quando alguém marca, aparece um aviso para todos.
- Avisos de quem entrou e saiu.
- Se o servidor cair ou o Render dormir, a voz e as telas continuam (vão direto entre os PCs). O programa reconecta por trás em menos de 5 segundos depois que o servidor volta, e já acorda o Render na hora.
- Sinal HTTP a cada 5 minutos enquanto o programa está aberto, para o Render não dormir no meio da conversa.
- Abre maximizado.

## Como funciona

- Programa de Windows (Electron). Voz e tela usam WebRTC, direto entre os computadores.
- Servidor mínimo (`server/`) só apresenta as pessoas umas às outras e repassa placar e estado. Não passa voz nem tela por ele e não guarda nada em disco.
- Chave da família: fica dentro do instalador e no servidor (variável `SALA_KEY`). Quem não tem a chave não entra.
- Voz: Opus, cancelamento de eco e de ruído ligados. Tela: um monitor inteiro, 1080p, 12 quadros por segundo.
- Quem chega na sala chama quem já estava (as ofertas nunca se cruzam). Um vigia refaz do zero a conexão de uma dupla que ficar travada.
- Para 4 pessoas cada computador fala com os outros 3. Funciona bem até umas 6 pessoas.

## Testado (cópias no mesmo PC)

- 4 pessoas entrando ao mesmo tempo, 6 rodadas seguidas: 72 de 72 duplas conectadas (antes da correção eram 22 falhas).
- Placar: marcações, desfazer e ranking iguais nos 4 PCs; avisos chegando para todos.
- Telas: 3 compartilhando, quem assiste vê 3 colunas; quem compartilha vê as outras 2 lado a lado.
- Parar e voltar a compartilhar, alguém entrando no meio, servidor caindo e voltando: tudo se recupera sozinho.
- Panes simuladas (oferta perdida): o vigia recomeça a dupla e ela conecta.
- Servidor derrubado por 18 s no meio da chamada (3 rodadas): voz continuou, tela compartilhada durante a queda chegou a todos quando ele voltou, ninguém precisou refazer a chamada. Quem fecha o programa sai da lista em menos de 5 s.
- Versão nova junto com a 1.1.0: conversam normalmente; numa queda, a 1.1.0 ainda derruba a chamada dela (precisa atualizar), mas volta sozinha.
- Voz nos dois sentidos com perda zero e buffer de 20 a 30 ms. Programa empacotado conectado no servidor real do Render.

## Não testado

- Entre casas diferentes (roteadores e operadoras reais). É aí que pode precisar de TURN.
- Escolha entre dois monitores reais (aqui só havia um).
- Aviso do Windows 11 para o microfone em outro PC.

## Servidor no Render (grátis)

- Serviço `sala-familia`, endereço `https://sala-familia.onrender.com`, plano Free, publicado a partir do repositório `emilyb2iq/sala-familia` (público, sem chave).
- A chave fica só na variável `SALA_KEY` do Render e no instalador.
- Cada push na branch `main` publica de novo sozinho.

Para gerar o instalador (ele já usa o endereço e a chave):

```powershell
cd C:\Users\fabio\Documents\sala-familia
.\gerar-instalador.ps1 -Url wss://sala-familia.onrender.com -Chave (Get-Content .chave-local.txt -Raw).Trim()
```

Custo: zero. Limites oficiais do Render grátis (lidos em 02/12/2026): 750 horas por mês (o uso de 9h às 12h em dias úteis dá cerca de 66 horas), 512 MB de memória, dorme após 15 minutos sem tráfego e leva cerca de 1 minuto para acordar. O programa chama `/health` a cada 5 minutos enquanto está aberto, para o servidor não dormir. Mesmo aberto o mês inteiro, 24 horas por dia, dá no máximo 744 horas, dentro das 750 grátis (desde que seja o único serviço grátis nessa conta do Render). A primeira pessoa do dia espera até 1 minuto (o programa avisa "Acordando a sala"). Plano B se a espera incomodar: Cloudflare Workers com Durable Objects (grátis, sem espera), mas exige reescrever o servidor.

## Instalar nos outros 3 computadores

1. Copie `dist\Sala da Familia Setup 1.2.0.exe` para o computador (pendrive ou WhatsApp). Este arquivo contém a chave: passe só para a família.
2. Dê dois cliques. Instala sozinho, cria o ícone "Sala da Familia" na área de trabalho e abre.
3. Se o Windows mostrar "O Windows protegeu seu computador" (o instalador não é assinado): clique em "Mais informações" e depois em "Executar assim mesmo".
4. Na primeira vez, digite o nome e clique em "Entrar na sala". Cada pessoa com um nome diferente.
5. Se o microfone não funcionar: Configurações do Windows > Privacidade e segurança > Microfone > ligue "Permitir que aplicativos da área de trabalho acessem o microfone".
6. Dica: use fone de ouvido para não dar eco quando duas pessoas estiverem na mesma casa.

Para atualizar quem já tem a versão antiga: é só rodar o instalador novo por cima. Nome e placar continuam.

## Rodar local para testes

```powershell
cd server; $env:SALA_KEY="uma-chave-com-16-letras-ou-mais"; node server.js
cd ..\app; $env:SALA_SERVER="ws://localhost:8080"; $env:SALA_KEY="uma-chave-com-16-letras-ou-mais"; npm start
```
