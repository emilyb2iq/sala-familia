# Sala de Operações FOREX

(antes "Sala da Família"; a partir da 1.3.0 o programa tem o nome novo e mantém nome, placar e senhas da versão anterior)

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
- Acesso remoto (1.3.0): botão "Controlar" ao lado de cada pessoa. Vê a tela inteira e usa mouse e teclado do outro PC, sem tempo limite. Só termina em "Sair do acesso remoto" (quem controla) ou "Encerrar" (aviso fixo no alto da tela de quem é controlado). Se a conexão cair, volta sozinho sem pedir de novo (o PC controlado espera até 10 minutos).
- Senha do acesso remoto: botão "Acesso remoto". Sem senha, aparece um pedido e a pessoa clica em Permitir (recusa sozinho em 60 s). Com senha, quem souber entra direto; na primeira vez pede a senha e pode salvar (fica cifrada pelo Windows). 5 senhas erradas travam por 10 minutos.
- Velocidade do acesso remoto: tela até 2560x1440 a 60 quadros por segundo, movimento do mouse num canal próprio sem fila, vídeo sem espera de quadros. Troca de monitor pelos botões "Tela 1", "Tela 2". Botões para tecla Windows e Alt+Tab (o PC de quem controla não deixa essas passarem).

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

## Acesso remoto: testado (cópias no mesmo PC, mouse e teclado gravados em arquivo)

- Senha certa, senha salva (entra só com o clique), senha errada e nova tentativa, sem senha com Permitir, Recusar.
- Clique caiu no centro exato do monitor principal (2560x1080); troca para o segundo monitor.
- Conexão derrubada no meio: voltou sozinha sem pedir de novo. Ao sair, tecla que ficou apertada foi solta.
- Duas pessoas controlando ao mesmo tempo (A controla B enquanto C controla A).
- Mouse e teclado de verdade no Windows pelo programa empacotado (sem compilar nada).

## Não testado

- Entre casas diferentes (roteadores e operadoras reais). É aí que pode precisar de TURN.
- Escolha entre dois monitores reais (aqui só havia um).
- Aviso do Windows 11 para o microfone em outro PC.
- Acesso remoto entre casas diferentes (atraso real depende da internet das duas casas).
- Limites do Windows no acesso remoto: tela de "Sim/Não" do administrador (UAC), tela de bloqueio e Ctrl+Alt+Del não podem ser controladas; programa aberto "como administrador" no PC controlado não recebe o mouse e o teclado.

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

1. Copie `dist\Sala de Operacoes FOREX Setup 1.3.0.exe` para o computador (pendrive ou WhatsApp). Este arquivo contém a chave: passe só para a família.
2. Dê dois cliques. Instala sozinho, cria o ícone "Sala de Operações FOREX" na área de trabalho e abre.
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

## Acesso Remoto FOREX (programa separado, motor RustDesk)

- Pasta `remoto/`. Instalador: `.\gerar-instalador-remoto.ps1` gera `dist\Acesso Remoto FOREX Setup <versão>.exe`.
- Motor: RustDesk 1.5.5 oficial (github.com/rustdesk/rustdesk, AGPL-3.0), assinado por Purslane.
  Arquivo `motor\rustdesk-1.5.5-x86_64.exe` (não vai para o Git). SHA256 24102101FEBD3CECD44A31B015C36221BB21BD5369A580435252B43353888CD9.
- Servidor de endereços do RustDesk: o público dele. A imagem vai direto e criptografada entre os PCs.
- A lista da família usa o mesmo servidor da Sala, na sala separada "remoto" (`hello-room`). Exige o servidor com salas (Render: Manual Deploy).
- "Configurar este PC": um aviso do Windows (Sim). Instala o motor como serviço, grava a senha fixa
  (com senha: entra direto; sem senha: quem está no PC clica em Aceitar) e desliga o som do PC controlado.
- Teste sem motor de verdade: `test-out\remoto-rd.ps1` (RD_FAKE).
