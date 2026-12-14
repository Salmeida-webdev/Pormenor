# Pormenor — sistema visual do painel

## Paleta da landing

| Token | Valor | Aplicação |
| --- | --- | --- |
| Canvas | #F3F5F7 | Fundo das áreas de trabalho |
| Superfície | #FFFFFF | Cards, formulários e filtros |
| Tinta | #22252C | Texto principal |
| Violeta | #6B4FD8 | Ações, gráficos e navegação ativa |
| Violeta profundo | #5138B1 | Ícones e texto de ação |
| Lavanda | #EEE9FF | Estados suaves, badges e realces |
| Violeta claro | #B6A8F2 | Realces sobre fundos escuros |
| Grafite | #21232C | Barra lateral, faixa superior e card SLO |
| Verde | #167A5B | Estado saudável |
| Âmbar | #A46214 | Estado de atenção |
| Vermelho | #B84653 | Estado crítico |

## Componentes

- Space Grotesk para títulos; IBM Plex Sans para interface; IBM Plex Mono para valores, horários e identificadores.
- Métricas em cards compactos com contorno superior semântico e ícone PNG dentro de badge pequeno.
- Serviços, incidentes, eventos e metas mantêm a superfície clara, com marcações violeta e cores de estado da landing.
- A navegação e o cabeçalho escuros retomam os blocos grafite da landing; o SLO usa o mesmo grafite com traço violeta claro.
- Ações principais usam violeta e texto branco. Filtros e ações secundárias usam branco e bordas cinza claras.

## Ícones e estados

- Ícones do painel são PNGs transparentes da mesma família, com variante clara para os fundos grafite. Não há emoji nem glifo de fonte ocupando espaços de ícone.
- Badges de ícone ficam entre 34 e 42 px; o desenho ocupa aproximadamente 70–80% desse espaço.
- Estados incluem normal, hover, foco visível, carregamento, erro, vazio e restrição por perfil. As cores de estado também aparecem em rótulos textuais.
- Movimento reduzido respeita prefers-reduced-motion.

## Composição responsiva

- Desktop mantém navegação lateral, cabeçalho, filtros em card próprio e quatro indicadores por linha.
- Em tablet, a navegação vira painel deslizante e as grades passam a duas colunas.
- Em telas estreitas, cards operacionais ficam em uma coluna e filtros mantêm controles legíveis.
