# Mouthful

Crie letras sincronizadas (`.lrc`) marcando cada verso no tempo da música — tocando direto do **YouTube** (só com o link) ou de um **arquivo de áudio** local.

## Como abrir

Dê dois cliques em **`Mouthful.bat`**. Ele inicia um servidor local e abre `http://localhost:5173` no navegador.
(O YouTube não toca se você abrir o `index.html` direto do disco.) Para encerrar, feche a janela preta.

## Como usar

1. **Fonte** — cole o link do YouTube e clique *Carregar*, ou vá em *Arquivo de áudio* e escolha/arraste o arquivo.
2. **1. Letra** — cole a letra, um verso por linha, e clique *Usar esta letra*.
3. **2. Sincronizar** — dê play e aperte **Espaço** no começo de cada verso. Errou? **Backspace** desfaz e volta o áudio.
4. **3. LRC** — confira, copie ou baixe o `.lrc` (**Ctrl+S**).

Na lista de linhas você pode: clicar no tempo para digitar (`mm:ss.xx`), ajustar ±0,1s, usar ⌖ para pegar o tempo atual,
▶ para ouvir a partir da linha, dar duplo clique no texto para editar, e inserir pausas (linhas vazias).
Também dá para importar um `.lrc` existente para corrigir.

O projeto é salvo automaticamente no navegador (a letra, as marcações e o link do YouTube).

## Atalhos

| Tecla | Ação |
|---|---|
| Espaço | marcar linha atual e avançar |
| Backspace | desfazer última marcação |
| P / K | play / pausa |
| ← / → | −/+ 2s (Shift: 5s) |
| ↑ / ↓ | mudar a linha atual |
| Ctrl+S | baixar .lrc |

Obs.: alguns vídeos têm a reprodução externa bloqueada pelo dono; nesse caso use outro upload da mesma música ou importe o áudio.
