# Quanto a transmissão tira do jogo

Gerado por `npm run bench -w desktop-app` em 2026-12-28.
AMD Ryzen 7 5700X 8-Core Processor (16 threads) · ANGLE (AMD, AMD Radeon RX 6750 XT (0x000073DF) Direct3D11 vs_5_0 ps_5_0, D3D11-32.0.21045.35002) · Electron 45.1.0

Um "jogo" WebGL sem limite de FPS roda em outro processo. O bench captura a janela dele e transmite em 1080p60, até 12 Mbps por pessoa, para espectadores na mesma máquina. Eles descartam a imagem antes de decodificar, então a queda é só de quem transmite. A referência é a média das medidas sem transmitir.

Com uma pessoa assistindo, o "encoder único" é o próprio encoder da conexão: a troca só acontece a partir de duas.

Cada linha é uma medida de 10 segundos, na ordem da tabela. O FPS do jogo costuma subir ao longo da execução, o que favorece quem é medido por último. Para comparar dois modos, repita-os alternados com `--cenarios`.

## Comparação alternada, jogo limitado pelo processador

Três rodadas de `base,unico:1,antigo:3,unico:3`, com `--jogo=steps=20&main=2&threads=15`. A queda usa a média das medidas sem transmitir logo antes e logo depois de cada rodada.

| Modo | Pessoas | FPS médio do jogo | Queda por rodada | Queda média | CPU (núcleos): app + processo GPU |
| --- | --- | --- | --- | --- | --- |
| Encoder único | 1 | 246 | 9,7% · 14,0% · 16,6% | 13,4% | 0,16 + 0,40 |
| Versão 1.11.0, um encoder por pessoa | 3 | 227 | 14,2% · 22,0% · 23,6% | 19,9% | 0,44 + 1,21 |
| Encoder único | 3 | 246 | 6,6% · 16,4% · 17,0% | 13,3% | 0,22 + 0,36 |

Com o encoder único, três pessoas custam ao jogo o mesmo que uma. Nas três rodadas ele ficou de 16 a 20 FPS acima da versão 1.11.0.

## Jogo limitado pela placa de vídeo

| Modo | Pessoas | FPS do jogo | 1% piores | Encoders | ms/quadro | CPU (núcleos): app + processo GPU | Encoder da GPU | Menor fps recebido | Upload (Mbps) | Limitado por |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Sem transmitir | – | 202 (-0.2%) | 128 (-12.6%) | – | – | 0.00 + 0.00 | 10% | – | – | – |
| Só a captura, ninguém vendo | – | 198 (-2.5%) | 136 (-7.6%) | – | – | 0.00 + 0.00 | 10% | – | – | – |
| Captura + prévia oculta da 1.11.0 | – | 197 (-3.1%) | 135 (-8.2%) | – | – | 0.05 + 0.00 | 0% | – | – | – |
| Versão 1.11.0, um encoder por pessoa | 1 | 198 (-2.2%) | 134 (-8.6%) | 1 GPU | 27.9 | 0.17 + 0.53 | 60% | 48 | 11 | – |
| Versão 1.11.0, um encoder por pessoa | 3 | 191 (-5.9%) | 104 (-29.5%) | 3 GPU | 24.1 | 0.46 + 1.59 | 80% | 45 | 31 | – |
| Versão 1.11.0, um encoder por pessoa | 5 | 189 (-6.7%) | 109 (-26.0%) | 5 GPU | 37.0 | 0.74 + 2.56 | 97% | 42 | 49 | – |
| Sem transmitir | – | 202 (-0.6%) | 148 (0.4%) | – | – | 0.01 + 0.00 | 10% | – | – | – |
| Encoder único | 1 | 196 (-3.5%) | 131 (-10.9%) | 1 GPU | 21.9 | 0.18 + 0.52 | 50% | 47 | 11 | – |
| Encoder único | 3 | 194 (-4.2%) | 123 (-16.7%) | 1 GPU | 18.2 | 0.22 + 0.57 | 60% | 47 | 20 | – |
| Encoder único | 5 | 192 (-5.1%) | 112 (-23.8%) | 1 GPU | 21.1 | 0.31 + 0.56 | 67% | 45 | 26 | – |
| Sem transmitir | – | 205 (0.8%) | 165 (12.2%) | – | – | 0.01 + 0.00 | 0% | – | – | – |

## Jogo limitado pelo processador

| Modo | Pessoas | FPS do jogo | 1% piores | Encoders | ms/quadro | CPU (núcleos): app + processo GPU | Encoder da GPU | Menor fps recebido | Upload (Mbps) | Limitado por |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Sem transmitir | – | 240 (-18.4%) | 48 (-64.2%) | – | – | 0.00 + 0.00 | 0% | – | – | – |
| Só a captura, ninguém vendo | – | 296 (0.9%) | 173 (27.4%) | – | – | 0.00 + 0.00 | 0% | – | – | – |
| Captura + prévia oculta da 1.11.0 | – | 293 (-0.2%) | 155 (14.4%) | – | – | 0.04 + 0.00 | 0% | – | – | – |
| Versão 1.11.0, um encoder por pessoa | 1 | 214 (-27.2%) | 48 (-64.8%) | 1 GPU | 26.7 | 0.16 + 0.43 | 59% | 39 | 10 | – |
| Versão 1.11.0, um encoder por pessoa | 3 | 219 (-25.3%) | 106 (-21.5%) | 3 GPU | 23.9 | 0.47 + 1.40 | 60% | 40 | 33 | – |
| Versão 1.11.0, um encoder por pessoa | 5 | 215 (-26.9%) | 125 (-8.0%) | 5 GPU | 26.5 | 0.68 + 1.92 | 87% | 36 | 54 | – |
| Sem transmitir | – | 314 (6.9%) | 179 (32.3%) | – | – | 0.01 + 0.00 | 0% | – | – | – |
| Encoder único | 1 | 252 (-14.3%) | 123 (-9.5%) | 1 GPU | 22.2 | 0.16 + 0.38 | 52% | 42 | 12 | – |
| Encoder único | 3 | 248 (-15.4%) | 157 (16.0%) | 1 GPU | 14.1 | 0.22 + 0.37 | 52% | 41 | 25 | – |
| Encoder único | 5 | 241 (-17.9%) | 160 (18.0%) | 1 GPU | 16.4 | 0.33 + 0.40 | 69% | 41 | 38 | – |
| Sem transmitir | – | 327 (11.5%) | 179 (32.0%) | – | – | 0.01 + 0.00 | 0% | – | – | – |
