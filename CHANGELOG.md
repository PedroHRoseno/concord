# Changelog

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e as versões seguem [semver](https://semver.org/lang/pt-BR/). A `1.0.0` saiu no `package.json` sem tag git. As tags públicas começam em `v1.1.0`.

## [2.0.1] - 2026-12-28

### Corrigido

- O botão sobre o Discord continua lá com o Concord fechado no X ou minimizado. Ele só aparecia com o Discord como janela ativa. Agora fica enquanto o Discord estiver à vista e em chamada, inclusive em outro monitor durante um jogo, e some quando outra janela cobre aquele ponto.

## [2.0.0] - 2026-12-28

### Adicionado

- Botão do Concord sobre o "compartilhar tela" do Discord. Durante uma chamada do Discord, ele aparece no lugar do botão original e abre só a janela de compartilhar, com o nome da sala que vai receber a transmissão. Quando alguém entra na sala do Concord, o aviso sai ao lado do botão. Vem ligado; a posição e a chave ficam em Ajustes > Transmissão e vídeo.
- O Concord abre com o Windows, na bandeja e sem entrar na sala. A chave fica em Ajustes > Sobre e atualizações, e desinstalar o app remove o registro.
- Um encoder só para todos que assistem. Antes, cada pessoa assistindo à sua tela abria mais um encoder. No teste com três pessoas e um jogo limitado pelo processador, a perda de FPS caiu de 20% para 13%, a mesma de uma pessoa só. O upload continua um por pessoa. Dá para desligar em Ajustes > Transmissão e vídeo.
- Nas suas transmissões, o painel de Stats soma todos que assistem: quantos encoders estão ativos, se rodam na placa de vídeo ou no processador e o upload total.

### Alterado

- Visual mais suave no desktop e no celular: luz ambiente em azul-petróleo no fundo, painéis de vidro translúcido, botões em pílula com gradiente turquesa e avatares com anel luminoso. Com vídeo no palco, o desfoque dos painéis é desligado para não pesar no jogo.
- A janela de compartilhar mostra a sala de destino e abre as opções em três colunas, sem espremer as miniaturas.
- A transmissão prefere o H.264 que a placa de vídeo codifica. A preferência anterior podia cair no processador, a cerca de 20 ms por quadro numa RX 6750 XT.
- Com a janela oculta ou minimizada, o Concord pausa animações, desfoques, miniaturas e estatísticas.

### Corrigido

- Abrir o Concord com ele na bandeja mostra a janela que já existe, em vez de criar outra instância.
- A foto de perfil preenche o círculo inteiro. O avatar do palco vazio não deixa mais um vão até o anel, e o envio corta as margens transparentes da imagem. Uma foto antiga com margem transparente precisa ser enviada de novo.
- Numa instalação nova, os volumes de entrada e de saída começam em 100%. Eles começavam em 0% até a pessoa mexer nos controles.
- O botão de compartilhar não mostra mais colchetes vazios quando o atalho não pôde ser registrado.

## [1.11.0] - 2026-11-15

### Alterado

- Nova identidade visual: fundo azul-noturno, superfícies elevadas com bordas sutis e destaque ciano com texto escuro nos botões principais, no desktop e no celular.
- O lobby ganhou barra lateral recolhível (Início, Criar / Entrar por código, Ajustes) com o seu perfil no rodapé, um card em destaque para a sala mais ativa com o botão "Entrar Agora" e uma grade com as outras salas. No celular, a navegação fica numa barra inferior.
- Nova logo do Concord no app, no ícone do Windows, na bandeja do sistema e no ícone do Android.
- Seletor Grade/Foco, barra de controles, lista da sala, chat e Jukebox seguem a nova paleta.

### Corrigido

- O palco vazio mostra só o nome da sala, sem o "Sala Sala geral" repetido.

## [1.10.1] - 2026-11-13

### Corrigido

- Em tela cheia, a webcam sobreposta à transmissão de tela deixa de ser um selo fixo de 160 px. Ela nasce proporcional ao palco e ganha as mesmas alças de redimensionar dos tiles fora da tela cheia (4 bordas e 4 cantos), com tamanho mínimo e sem sair do palco. Ao entrar ou sair da tela cheia, ou ao redimensionar a janela, a posição acompanha o palco e o tamanho segue o padrão da webcam para aquele palco, com teto de 360 px: ela não passa a cobrir metade da transmissão.

## [1.10.0] - 2026-11-13

### Adicionado

- No desktop, a fila da Jukebox pesquisa músicas por nome, não só por link. A busca sai do próprio computador direto para o YouTube, sem chave de API e sem passar pelo servidor. Colar um link continua funcionando.

### Corrigido

- O volume da Jukebox fica baixo de verdade na ponta de baixo do slider. O player do YouTube travava qualquer volume de 1% a 5% em 5% e às vezes ignorava o volume do app ao começar a faixa. Agora o app ajusta o volume do vídeo direto, em curva quadrática (20% do slider vira 4% de amplitude).

### Removido

- A Jukebox saiu do celular. O app mobile entra na sala sem música, e os votos para pular contam só quem ouve a Jukebox.

## [1.9.3] - 2026-11-13

### Corrigido

- A faixa da Jukebox não some mais logo depois de adicionada. Um erro do player do YouTube deixa de contar como "faixa terminada" e de avançar a fila: o app mostra o motivo e só pula sozinho quando o vídeo em si é o problema (removido, privado ou com embed bloqueado).
- No Windows, o player do YouTube passa a receber um Referer https do app. O renderer abre de `file://`, que não envia nenhum, e o YouTube recusava a faixa com o erro 153.

## [1.9.2] - 2026-11-07

### Corrigido

- O card da Jukebox saiu do palco e foi para o topo da lista Na Sala, acima de quem está conectado. Recolher a barra esconde o player.

## [1.9.1] - 2026-11-06

### Corrigido

- A música da sala toca no aparelho de cada pessoa. A fila deixa de ficar muda e avança quando a faixa termina. Se o navegador bloquear o autoplay, o card pede um clique para sincronizar.

## [1.9.0] - 2026-11-06

### Adicionado

- Jukebox na sala, com fila compartilhada, links do YouTube e do Spotify, pulo pelo autor ou por voto de metade da sala, e volume da música começando em 20%.

### Corrigido

- Compartilhar uma janela minimizada não traz essa janela para a frente. Um jogo em tela cheia exclusiva fica em espera até o usuário voltar, e o seletor guarda a última miniatura.

## [1.8.2] - 2026-11-06

### Melhorado

- O fundo borrado da grade passa a atualizar a cada 5 minutos. O primeiro quadro continua saindo assim que a tela começa.

## [1.8.1] - 2026-11-05

### Adicionado

- Prévia WebP da transmissão de tela, enviada na hora para quem entra na sala.
- Escala da interface no desktop, com 90% a 150%, atalhos Ctrl + =, Ctrl + - e Ctrl + 0, e escala automática em monitores grandes.
- Seção Aparência nos ajustes.

### Melhorado

- Uma queda curta da live mantém o card e a tela cheia por 10 segundos, com o último quadro e a reconexão automática.
- O seletor de sala abre por cima da janela, com quem está em cada sala e a opção de criar uma sala.
- O estado da conexão fica no dock, com o ping.
- Toda transmissão de tela aparece no palco como card para assistir, e o botão na lista da sala ocupa a largura do card.
- O lobby separa o perfil das salas, e cada sala mostra o nome de quem está dentro.
- A grade recalcula cards 16:9 ao redimensionar a janela.
- A barra lateral, o dock e a barra de layout ficam maiores. O palco vazio vira um painel da sala.

### Corrigido

- Janela minimizada no Windows volta à lista de captura e é restaurada antes de compartilhar.
- A tela cheia não fecha quando a transmissão oscila por um instante.

## [1.8.0] - 2026-11-03

### Adicionado

- Anel verde de fala no avatar, medido depois do gate no microfone local e na voz recebida.
- Volume de entrada e de saída, teste do microfone e barra de sensibilidade com zona cortada e zona transmitida.
- Lista de salas ao vivo no lobby e troca de sala pelo nome no topo, sem banco.
- Sala oculta, que não aparece na lista.

### Melhorado

- Cards da sala abrem o menu no clique. O header mostra o perfil e o botão do APK, sem a contagem repetida de pessoas.
- A entrada com auto-join mostra a logo até a sala conectar. A sidebar usa skeletons e o vídeo aparece no primeiro quadro.

## [1.7.0] - 2026-11-03

### Adicionado

- Supressão de ruído com RNNoise no microfone, com fallback de high-pass e noise gate, e os modos Básico e Estúdio.
- Chat com mensagens agrupadas, lightbox de imagem e prévia de links via `GET /unfurl`.
- Menu de volume da voz e da live na lista da sala.
- Ajustes em tela cheia, com perfil, voz, vídeo, sons, atalhos e sobre.
- Barra de layout que mostra só as ações do modo Grade ou do modo Foco.

## [1.6.0] - 2026-11-03

### Adicionado

- Chat de voz P2P, com track `voice` separada, Opus mono, detecção de fala, volume individual de 0 a 200%, mute e ensurdecer.
- Chat de texto com histórico de 100 mensagens, links, pré-visualização e imagem WebP.
- App Android em Capacitor, com câmera frontal/traseira, Wake Lock e aviso de versão.
- `GET /turn` no servidor, com credencial efêmera da Cloudflare e STUN quando a chave não está configurada.
- Job `build-android`, que anexa o APK assinado à mesma Release do instalador Windows.
- Botão para baixar o APK a partir do desktop.

### Melhorado

- Clientes antigos deixam de receber streams de voz. O palco no celular vira lista, gaveta e tela cheia por CSS.

## [1.5.0] - 2026-10-31

### Adicionado

- Tela cheia com webcams em PiP e barra que se esconde sozinha.
- Notas da release no fluxo de atualização.

### Melhorado

- Instalador NSIS one-click, por usuário, para a atualização instalar sem UAC. O download continua sob confirmação.
- Seletor de fontes e captura no processo principal.

## [1.4.0] - 2026-10-31

### Adicionado

- Escolha do dispositivo de saída de áudio.
- Presença no Discord, com Client ID configurável.
- Reconexão da sessão WebRTC.

### Melhorado

- Player da transmissão, cartões do palco e captura de tela.

## [1.3.1] - 2026-10-30

### Corrigido

- A atualização só baixa depois da confirmação. `autoDownload` permanece desligado.

## [1.3.0] - 2026-10-30

### Adicionado

- Modo foco no palco.
- Webcams publicadas de forma automática na sala.
- Perfil com avatar WebP 96×96, cor e status.

## [1.2.0] - 2026-10-30

### Adicionado

- Sons de interface e diálogo de atualização.
- Ajustes de atalho e de dispositivo no painel de configurações.

### Melhorado

- Barra de controle, palco, lista de membros e barra de título.

## [1.1.1] - 2026-10-30

### Corrigido

- Controles da live no player, no palco e nos cartões.

## [1.1.0] - 2026-10-30

### Adicionado

- Palco livre, com cards arrastáveis, redimensionáveis e presets de posição.
- Áudio de sistema por WASAPI loopback, isolado por janela ou com o processo do Concord excluído na tela inteira.

## [1.0.0] - 2026-10-30

### Adicionado

- Aplicativo Electron com janela própria, bandeja, atalho global e instalador Windows.
- Compartilhamento de tela e webcam em mesh WebRTC, com lobby, seletor de fonte e estatísticas.
- Servidor de sinalização WebSocket separado, com sala em memória.
- Workflows de CI e de release no GitHub Actions.
- Electron 45.1.0 fixado para o empacotamento.

[1.6.0]: https://github.com/PedroHRoseno/concord/releases/tag/v1.6.0
[1.5.0]: https://github.com/PedroHRoseno/concord/releases/tag/v1.5.0
[1.4.0]: https://github.com/PedroHRoseno/concord/releases/tag/v1.4.0
[1.3.1]: https://github.com/PedroHRoseno/concord/releases/tag/v1.3.1
[1.3.0]: https://github.com/PedroHRoseno/concord/releases/tag/v1.3.0
[1.2.0]: https://github.com/PedroHRoseno/concord/releases/tag/v1.2.0
[1.1.1]: https://github.com/PedroHRoseno/concord/releases/tag/v1.1.1
[1.1.0]: https://github.com/PedroHRoseno/concord/releases/tag/v1.1.0
[1.0.0]: https://github.com/PedroHRoseno/concord/commit/db69212
