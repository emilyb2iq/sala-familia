# Sala da Família

Sala de voz e tela só da família. Abre o programa e já está na sala. Sem link, sem reunião, sem autorização.

## Como funciona

- Programa de Windows (Electron). Voz e tela usam WebRTC, direto entre os computadores.
- Servidor mínimo (`server/`) só apresenta as pessoas umas às outras. Não passa voz nem tela por ele.
- Chave da família: fica dentro do instalador e no servidor (variável `SALA_KEY`). Quem não tem a chave não entra.
- Voz: Opus, cancelamento de eco e de ruído ligados. Tela: um monitor inteiro, escolhido na hora, 1080p, 12 quadros por segundo.
- Para 4 pessoas cada computador fala com os outros 3. Funciona bem até umas 6 pessoas.

## Testado (duas e três cópias no mesmo PC, servidor local)

- Voz nos dois sentidos, com perda zero, atraso de rede 0 a 3 ms e buffer de 30 ms.
- Tela de 1920x810 chegando em todos, inclusive para quem entra depois, e voltando ao parar e compartilhar de novo.
- Instalador e programa empacotado abrem, leem a configuração e conectam.

## Não testado

- Entre casas diferentes (roteadores e operadoras reais). É aí que pode precisar de TURN.
- Escolha entre dois monitores reais (aqui só havia um).
- Aviso do Windows 11 para o microfone em outro PC.

## Publicar o servidor no Render (grátis)

1. Crie um repositório privado novo no GitHub só para esta pasta (`sala-familia`).
2. No Render: New > Blueprint, escolha o repositório. Ele lê o `render.yaml`.
3. Quando pedir `SALA_KEY`, cole a chave da família (use a do arquivo `.chave-local.txt` ou gere outra com 32 letras e números).
4. Aguarde ficar Live. O endereço será parecido com `https://sala-familia.onrender.com`. Abra `/health`: deve responder `ok`.
5. Gere o instalador (ele troca `https` por `wss`):

```powershell
cd C:\Users\fabio\Documents\sala-familia
.\gerar-instalador.ps1 -Url wss://sala-familia.onrender.com -Chave SUA_CHAVE
```

Custo: zero. Limites oficiais do Render grátis (lidos em 02/12/2026): 750 horas por mês (o uso de 9h às 12h em dias úteis dá cerca de 66 horas), 512 MB de memória, dorme após 15 minutos sem tráfego e leva cerca de 1 minuto para acordar. A banda tem franquia mensal, mas a sinalização usa poucos KB por entrada. O programa manda uma mensagem mínima a cada 4 minutos para o servidor não dormir no meio da conversa. Plano B se a espera de 1 minuto incomodar: Cloudflare Workers com Durable Objects (grátis, 100 mil requisições por dia, sem espera de 1 minuto), mas exige reescrever o servidor.

No plano grátis o Render dorme após 15 minutos parado. A primeira pessoa do dia espera até 1 minuto (o programa avisa "Acordando a sala"). Depois entra na hora.

## Instalar nos outros 3 computadores

1. Copie `dist\Sala da Familia Setup 1.0.0.exe` para o computador (pendrive ou WhatsApp). Este arquivo contém a chave: não publique em lugar aberto.
2. Dê dois cliques. Instala sozinho, cria o ícone na área de trabalho e abre.
3. Se o Windows mostrar "O Windows protegeu seu computador" (o instalador não é assinado): clique em "Mais informações" e depois em "Executar assim mesmo".
4. Na primeira vez, digite o nome e clique em "Entrar na sala".
5. Se o microfone não funcionar: Configurações do Windows > Privacidade e segurança > Microfone > ligue "Permitir que aplicativos da área de trabalho acessem o microfone".
6. Dica: use fone de ouvido para não dar eco quando duas pessoas estiverem na mesma casa.

## Rodar local para testes

```powershell
cd server; $env:SALA_KEY="uma-chave-com-16-letras-ou-mais"; node server.js
cd ..\app; npm start
```
