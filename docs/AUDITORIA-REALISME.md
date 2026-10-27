# Auditoria interna de realisme — pinzells i motor visual

Data: 2026-10-25 · Versió auditada: 0.4.0 · Maquinari: Mac amb GPU Apple (Metal) a Chrome amb WebGPU.

Primera vegada que el motor s'ha vist funcionant en una GPU real. Les mesures s'han fet amb l'arnès `?headless=1`
(`window.__linseed`): pinzellades rectes de 1650 px, llegint el pla d'alçades (µm) amb `engine.readTiles()` i
renderitzant amb `engine.readFrame()`.

## Resum

El motor té una base física sòlida (cerres amb molla, dipòsit/recollida per cerra, barreja Kubelka–Munk,
capes òptiques, assecat), però **els paràmetres el fan semblar un traç de vector**: la pintura s'acaba massa
aviat, la capa és massa prima, el relleu és massa suau per veure's sota la llum i l'oli no brilla. El problema
principal no és d'arquitectura sinó de calibratge, més dues peces que falten (llum d'entorn i un model de
reserva de pintura que es buidi de manera gradual).

## Troballes (mesurades)

| #   | Àrea              | Què passa                                                                                                            | Mesura                                                                 | Gravetat        |
| --- | ----------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------- |
| 1   | Càrrega           | El pinzell es queda sense pintura a 1/3 d'una pinzellada llarga                                                      | Alçada mitjana: 61 µm a 200 px → 19 µm a 600 px → 1,7 µm a 900 px      | **Crítica**     |
| 2   | Càrrega           | Quan s'acaba, s'acaba de cop: no hi ha la cua de pinzell sec (scumble)                                               | La punta es buida en ~10 px quan la reserva arriba a 0                 | Alta            |
| 3   | Espàtula          | L'espàtula diposita una pel·lícula gairebé invisible                                                                 | 3,9 µm de mitjana (una espàtula real: 300–1000 µm)                     | **Crítica**     |
| 4   | Cos de la pintura | La pel·lícula d'un pinzell de porc carregat és massa prima                                                           | 60 µm màx. al principi; l'oli real d'un pinzell carregat fa 100–300 µm | Alta            |
| 5   | Relleu            | Els solcs de les cerres són massa poc profunds i suaus; el normal surt d'un Sobel 3×3 que encara suavitza més        | Pendent típic ≈ 0,07 (4°): sota la llum no es veu la textura           | Alta            |
| 6   | Brillantor        | L'oli humit es veu mat. Només hi ha especular d'una llum puntual i quasi cap normal hi apunta                        | Sense reflexos a les crestes                                           | Alta            |
| 7   | Assecat           | L'oli s'asseca en 2–3 minuts (`wetTau` 150 s). L'oli real triga hores: el mullat sobre mullat desapareix massa aviat | τ = 150 s                                                              | Mitjana         |
| 8   | Llum              | La llum per defecte (50° d'elevació) amaga el relleu; la pintura es fotografia a 30–40°                              | —                                                                      | Mitjana         |
| 9   | Pinzell sec       | Gairebé invisible fins i tot amb càrrega alta                                                                        | —                                                                      | Mitjana         |
| 10  | Mescla            | Groc + ultramar dona un verd oliva fosc i uniforme; les cintes de color de cada cerra es perden ràpid                | Visual                                                                 | Baixa           |
| 11  | Paleta            | 11 pigments, molt foscos i apagats; no hi ha paletes ni noms d'agrupació                                             | —                                                                      | Alta (producte) |

Coses que ja estan bé: la dinàmica de cerres (marques diferents per pinzell, vores irregulars), la paritat
GPU↔CPU (0,78 %), les veladures transparents (alizarina sobre blanc) i les vores trencades del pinzell fan.

## Causa arrel de la càrrega (troballes 1–2)

Per cerra: `dipòsit/px = massaPunta × depositRate × força`. La punta es reomple de la reserva a
`REFILL_RATE × dèficit`. En estat estable la punta queda al ~71 % i el pinzell gasta
≈ `0,0057 × capacitat` per px i per cerra, és a dir, **tota la càrrega en ~175 px a força 1** (~120 px apretant).
A més, la reserva i la punta compartien una sola escala (`capacity`): no es podia fer durar més el pinzell
sense fer la capa més gruixuda.

## Correccions aplicades en aquesta ronda (v0.5.0)

**Càrrega de pintura (troballes 1–3).**

1. **Reserva separada de la punta.** Cada pinzell té un `reservoir` (múltiple de la capacitat de la punta,
   10–16×). El gruix de la pinzellada depèn de la punta; la distància que pinta, de la reserva.
2. **Saturació del pèl.** La punta es manté plena en proporció a com de saturat està el pèl respecte d'un
   pinzell carregat del tot (`TIP_TARGET_MIN + … × sat^0.6`), i el flux capil·lar també
   (`FLOW_FLOOR + … × sat^0.75`). Resultat: una sucada lleugera fa una veladura prima, una de plena fa
   empast, i tota pinzellada s'aprima gradualment fins a acabar en pinzell sec sobre els fils de la tela.
   La GPU (`bristle_load.wgsl`) i la CPU (`stepLoad`) fan exactament el mateix.
3. **La quantitat de càrrega pesa més** (reserva ∝ quantitat^1,8): al 35 % el pinzell s'esgota i fa scumble;
   al 85 % pinta tota la tela.

**Material i pinzells (troballes 4–5, 9).**

4. Calibratge del cos de cada pinzell (porc, bright, round, fan, sable, espàtula, sec).
5. **Pèls que s'agrupen en flocs** (`clump`): striacions i petits buits com en una pinzellada real.
6. **Pèls que deriven** lateralment sobre el gra de la tela (`wander`): vores irregulars i solcs no rectilinis.
7. **Espàtula inclinada** (−34° respecte de la trajectòria), com s'arrossega de debò.

**Render (troballes 5–6, 8 i fidelitat de color).**

8. **Llum calibrada**: una capa plana i gruixuda sota la llum per defecte reflecteix exactament el seu color.
   Abans la superfície rebia 1,9× la llum i l'ACES desplaçava els tons (el groc de cadmi sortia llimona).
   Ara el to-mapping preserva el to i només comprimeix els reflexos.
9. **Reflex d'entorn d'estudi** (finestra suau en la direcció de la llum + sala fosca, amb Fresnel): l'oli humit
   brilla a les crestes, el sec queda setinat.
10. **Normals més nítides** (diferències centrals barrejades amb Sobel).
11. **Tela preparada amb gesso blanc** (abans tenia un to de lli cru i fosc) i llum per defecte a 41°.

**Assecat (troballa 7).** τ base de 20 min (abans 150 s) i un botó «Assecar» (passa un dia) per pintar per capes.
També s'ha corregit un error: un salt de temps llarg no assecava la pintura (`tickDrying` comparava amb el
final de l'interval).

**Paletes (troballa 11).** 9 paletes amb nom: Studio Oils (17 colors) i les 8 de referència, amb cada color
variat un 1 % per canal.

## Pendent (següents rondes, per ordre d'impacte)

1. Contacte de les cerres amb el relleu (ara les cerres veuen una tela plana): les crestes seques haurien
   d'agafar més pintura que les valls, cosa que es nota molt en el pinzell sec.
2. K i S per pigment (Kubelka–Munk de dues constants): ara ultramar + blanc queda massa blau i groc + blau,
   massa fosc.
3. El pinzell sec continua sent molt subtil (1–6 µm); el patró del teixit es veu massa regular en scumbles.
4. Viscositat/cos per pigment (el blanc de titani és més pastós que l'alizarina).
5. AO progressiu de més qualitat quan no es pinta, i mipmaps quan s'allunya la vista.
6. Pinzell brut entre pinzellades (ara cada pinzellada torna a carregar el pinzell net).
7. No està verificat que l'assecat («Assecar») quedi desat si es tanca l'app just després: les tessel·les
   es desen amb cada pinzellada, no amb l'assecat.

## Verificació

Mateix escenari abans i després: porc pla, 28 px, groc + ultramar, 85 %, pinzellada recta de 1650 px amb
la pressió del guió de proves (puja fins al 80 % i baixa al 30 % a partir de ~1370 px). GPU Apple (Metal).

| Punt de la pinzellada | Abans  | Després |
| --------------------- | ------ | ------- |
| 200 px                | 61 µm  | 43 µm   |
| 600 px                | 19 µm  | 97 µm   |
| 900 px                | 1,7 µm | 91 µm   |
| 1100 px               | ~0 µm  | 65 µm   |
| 1400 px (pressió 30%) | 0 µm   | 18 µm   |
| 1700 px (pressió 30%) | 0 µm   | 15 µm   |
| Espàtula (mitjana)    | 3,9 µm | 227 µm  |

Amb pressió constant (60 %), el porc al 85 % pinta tota la tela i passa de 71 a 48 µm; al 35 % fa un scumble
de 6–11 µm. Glaçat d'alizarina al 25 %: 8 µm (transparent), al 50 %: 26 µm, al 85 %: 88 µm.

Proves: 55 tests unitaris i visuals, 11 tests e2e (incloent el motor real a SwiftShader i la paritat GPU↔CPU,
1,70 % de diferència mitjana), validació de tots els shaders amb naga.

## Ronda 2 (v0.6.0) — ombres estranyes, aspecte plasticós, eines

### Ombres fosques on s'amuntega la pintura

Reproduït fregant el pinzell endavant i enrere al mateix lloc: l'alçada de la pintura arribava a
**3,9 milions de µm** (uns 4 m) i aquests pics feien les taques negres. Tres causes, totes corregides a la GPU i a
la CPU:

1. **Recollida sense conservació de massa.** Totes les cerres d'un lot llegeixen l'estat del llenç d'abans del
   lot, així que desenes de contactes es podien endur cadascun la meitat de la mateixa pintura, i el pinzell la
   tornava a dipositar: pintura creada del no-res. Ara la recollida es reparteix segons el solapament real dels
   contactes del lot (`contactOverlap`).
2. **El desplaçament de pintura humida en recollia dels veïns sense treure-la'n** (advecció semi-lagrangiana no
   conservativa). Ara mai no supera ni el que hi havia ni el que hi arriba.
3. **La humitat podia sortir de [0, 1] i esdevenir NaN**, cosa que esborrava l'alçada i deixava un "forat" de tela
   neta. S'ha limitat la humitat, s'ha posat un sostre físic de 3 mm i hi ha guardes perquè cap valor no finit
   entri al llenç.

A més, un pinzell carregat sobre una capa humida gruixuda ara llisca i empeny la pintura en lloc d'apilar-la
(`WET_SLIDE_UM`). Amb el mateix fregat, l'alçada queda entre 190 i 380 µm.

### Llum i aspecte plasticós

| Causa                                      | Abans                          | Ara                                       |
| ------------------------------------------ | ------------------------------ | ----------------------------------------- |
| Rugositat de l'oli humit                   | 0,07 (mirall)                  | 0,24, més una gra microscòpica de pigment |
| Finestra d'estudi reflectida               | 5,0                            | 2,4 i més suau                            |
| Llum que s'escampa dins la capa de pintura | cap (ombrejat de plàstic opac) | _wrap lighting_ 0,2                       |
| Ombres del relleu                          | fins a 85 % de foscor          | màxim 50 %, més suaus                     |
| Oclusió ambiental                          | 1,1                            | 0,75                                      |

La calibració de color de la ronda 1 es manté: una capa plana continua mostrant exactament el seu color.

### Auditoria d'eines

| Eina d'un pintor a l'oli                                                      | Abans              | Ara                                                  |
| ----------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------- |
| Pinzells (porc pla, bright, filbert, rodó, ventall, sable, pinzell sec)       | ✅                 | ✅                                                   |
| Espàtula                                                                      | ✅                 | ✅                                                   |
| **Rigger** (pèl llarg i fi per a línies)                                      | ❌                 | ✅                                                   |
| **Difuminador** (pinzell net que fon colors humits sense afegir pintura)      | ❌                 | ✅                                                   |
| **Drap** (treu pintura humida i descobreix la tela; la pintura seca es queda) | ❌                 | ✅                                                   |
| Dissolvent / medi per diluir                                                  | ❌                 | ❌ pendent (cal un model de concentració de pigment) |
| Esgrafiat (rascar fins a la tela)                                             | parcial (espàtula) | parcial                                              |

Tocar un color amb el difuminador o el drap actius torna al darrer pinzell de pintar.

### Selector d'eines

Ja no té text: cada eina es mostra amb **una pinzellada real que ha fet** (renderitzada pel motor, `npm run previews`
regenera les imatges). Les eines netes (difuminador, drap) formen un grup a part. El botó de la barra mostra la
pinzellada de l'eina activa. Els noms queden com a etiqueta d'accessibilitat i com a tooltip al Mac.

### Proves

58 tests unitaris i visuals (nous: el drap treu pintura humida i respecta la seca; el difuminador no afegeix
pintura i suavitza la vora entre dos colors), 11 tests e2e i paritat GPU↔CPU de 1,63 %.

## Ronda 3 (v0.7.0) — profunditat de l'impasto, panell de superfície, pinzells grans

### Poc impasto

Les capes es simulen amb el gruix real (desenes o centenars de µm). Sota el llum de 41° i amb 150 µm per píxel, aquests
pendents queden molt suaus i el relleu es llegia pla. Ara l'ombrejat aplica un **guany visual d'alçada** (`IMPASTO_GAIN`
3,5) a les normals, a l'oclusió i a les ombres projectades. La pintura no canvia de gruix, i per tant tampoc canvien la
càrrega ni la física: només es veu com a l'estudi, amb llum rasant, a un braç de distància. La recerca dona un relleu real
de fins a 1–3 mm (escaneigs d'impasto, Elkhuizen et al. 2019).

### Panell «Light & surface» (equivalent al de Rebelle 8)

Rebelle 8 té, a Visual Settings, _Impasto Depth_, _Gloss_, _SoftShadows_ (força i alçada), _Paper Texture_ i
_Paint Texture_, i no permet orientar la llum. El nostre panell té:

| Control                                      | Rang                | Què fa                                                                                     |
| -------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------ |
| Looks: Studio, Raking, Window, Varnish, Flat | —                   | combinacions preparades (rasant per jutjar el relleu, finestra suau, vernissat, color pla) |
| Dial del llum + Height + Bright              | 360°, 5–90°, 0,2–2× | direcció, alçada i intensitat del llum (Rebelle no ho té)                                  |
| Impasto                                      | 0–300 %             | profunditat del relleu (guany de les normals)                                              |
| Gloss                                        | 0–200 %             | brillantor de l'oli (mat → setinat → vernissat)                                            |
| Shadows                                      | 0–200 %             | ombres que projecten les crestes                                                           |
| Occlusion                                    | 0–200 %             | foscor als solcs i entre crestes                                                           |
| Texture                                      | 0–200 %             | gra de la tela sota la pintura prima                                                       |
| Interruptor de relleu                        | on/off              | treu i torna a posar el relleu                                                             |

Es desa amb cada quadre. Els quadres antics prenen el valor per defecte (100 %).

### Ratlles regulars a l'espàtula

Les passades d'espàtula mostraven barres transversals cada ~24 px, és a dir, una per cada lot de 32 passos de simulació.
Hi havia dues causes:

1. Al començament de cada lot, els pèls llegien la tela a sota seu, on hi havia la pintura que el mateix pinzell acabava
   de deixar (recollien més i dipositaven menys). Ara llegeixen **davant del pinzell**, on el pinzell troba la pintura,
   igual que el _snapshot_ de Chu et al. (2010) que la recerca recomana.
2. El desplaçament de pintura humida s'aplicava amb el temps de tot el lot i amb un límit fix per lot, de manera que els
   píxels de la frontera entre lots es desplaçaven el doble. Ara és proporcional al temps que el pinzell ha estat sobre
   cada píxel.

Correlació de l'ondulació al període del lot (perfil d'alçada al llarg de la passada):

| Eina                | Abans | Ara                                             |
| ------------------- | ----- | ----------------------------------------------- |
| Espàtula            | 0,48  | 0,04                                            |
| Pinzell pla de porc | 0,73  | 0,45 (residual, dins la textura de les estries) |

També s'ha corregit la línia estranya a l'inici de les passades d'espàtula i de pinzell pla: el pinzell s'orientava de
costat fins al segon pas.

### Pinzells més grans

Les mides màximes passen de 60–160 px a 200–600 px (5–9 cm en una tela de 30 cm). Amb el mateix nombre de pèls, un pinzell
gran quedava com un feix d'espaguetis, perquè els pèls eren massa espaiats. A partir d'una mida per eina (`hairSize`), el
pinzell guanya pèls (fins a 256) i cada pèl s'eixampla prou per tancar els buits. La pintura de cada pèl es reparteix
perquè la capa tingui el mateix gruix, i la deriva lateral dels pèls creix menys que el pinzell.

### Acabat per eina

La recerca indica que una brillantor uniforme és el que fa semblar la pintura de plàstic. Ara cada eina deixa el seu
acabat (rugositat): espàtula 0,12 (planells brillants), pèl de porc 0,42, sable 0,28 i pinzell sec 0,6 (mat). L'oli
fresc és més llis que sec, i en assecar-se perd una mica de brillantor però manté la diferència entre eines.

### Pendent (de la recerca, [docs/research/brush-marks.md](research/brush-marks.md))

- Cresta de pintura al final de la passada en aixecar el pinzell a poc a poc, i final en pinta en una passada ràpida.
- Un pinzell rodó que es divideix en 2–4 feixos amb poca càrrega i molta pressió.
- Més de 256 pèls per a pinzells molt grans (estries encara més fines).
- Ondulació residual per lot als pinzells de pèl, més petita que abans.

## Ronda 4 (v0.8.0) — capes i configuració del full

### Capes

En un oli real, separar colors vol dir pintar sobre una capa seca. Aquí cada capa és una pel·lícula física independent:

- **Separació:** la pintura humida només es barreja i es recull dins de la seva capa. El blau arrossegat sobre un groc
  humit de la mateixa capa queda verd fosc (36, 51, 34). Si el blau va en una capa a part, queda blau (34, 49, 138).
- **Composició òptica:** cada capa es desa com el color de la seva pel·lícula sobre la imprimació. A sobre d'una altra
  capa, actua com un filtre on és prima (una veladura de carmí sobre groc dona un taronja vermellós) i cobreix on és
  gruixuda i opaca. L'opacitat de la capa suavitza l'efecte.
- **Relleu:** les alçades de totes les capes visibles se sumen. Les normals, l'oclusió i les ombres projectades veuen
  la pila sencera.
- **Fusionar cap avall** combina les dues capes tal com es veien, amb la mateixa fórmula del render.
- **Desfer** recorda a quina capa pertany cada pinzellada, i per això funciona encara que sigui activa una altra capa.
- **Assecat:** s'asseca cada capa humida, no només l'activa.

Implementació: textures 2D en array (una capa per slot) a la GPU, fins a 8 capes de ~20 bytes per píxel cadascuna (uns
84 MB per capa en una tela de 2048²). Les capes noves creixen sota demanda.

### Configuració del full

| Opció                  | Valors                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Textura                | lli fi, lli mitjà, cotó gruixut, **jute** (fils gruixuts amb nusos), **paper per a oli** (gra premsat en fred, sense trama), tauler llis |
| Color de la imprimació | gesso blanc, lli imprimat, ivori, lli cru, gris, gris blavós, imprimatura d'ocre, de siena, d'ombra, gesso negre i qualsevol color       |
| Imperfeccions          | 0–100 %: crestes del pinzell de gesso, fils més gruixuts, imprimació desigual, motes                                                     |
| Format (quadre nou)    | quadrat, 4:5, 3:4, 2:3, A (1:√2), 9:16; vertical o horitzontal; 1536–4096 px                                                             |

Les veladures deixen veure el color de la imprimació: una imprimatura tenyeix tot el quadre, com en la pintura clàssica.

### Proves

Hi ha un test nou al navegador amb GPU: dues capes no es barregen, amagar la capa de dalt mostra la de sota i fusionar
conserva la imatge. També hi ha tests unitaris de l'historial per capes i de la persistència per capes, inclosa la
migració de quadres antics. La paritat GPU↔CPU, que ara inclou les imperfeccions, és de 1,55 %.

## Ronda 5 — repintar sobre humit, ombres de contacte, teles escanejades

### "Bultos" en pintar a sobre de pintura humida

Amb el mapa d'alçades (llegit de la GPU) es veien dues causes:

1. **Les pinzellades humides s'apilaven.** On dues pinzellades es creuaven, el gruix es duplicava (porc pla: 100 µm →
   189 µm), i les estries de totes dues se sumaven en una quadrícula de grumolls. A més, com que el pèl llegeix la tela
   una mica per davant seu, en apropar-se a pintura humida deixava de pintar massa aviat (una franja prima abans de
   cada creu) i després ho apilava tot a sobre.
2. **Un pic a l'inici de cada pinzellada** (fins a 1,2 mm en un punt): els pèls, que van amb retard respecte del
   mànec, s'amunteguen on el pinzell es posa i hi descarreguen la pintura de cop.

Correccions (GPU i bessó CPU):

- **El pèl carregat "llisca" sobre la pintura humida que ja hi havia** (no sobre la de la mateixa pinzellada: l'alçada
  de la capa es desa en començar cada pinzellada, `strokeBase`). Diposita menys i rasca el que sobresurt del seu camí,
  tot en proporció al gruix que diposita ell mateix, de manera que funciona igual amb l'espàtula i amb una veladura.
  La pintura rascada pren el color d'on és el pèl, no el de la tela de davant.
- **Els pèls premuts aplanen el relleu humit** que tenen a sota abans de dipositar: només queden les marques dels pèls
  que hi passen ara.
- **La pintura es transfereix al llarg del camí de cada pèl** (70 %): un pèl que gairebé no es mou diposita poc.

| Mesura (model CPU, porc pla 40 px, 85 %)  | Abans      | Ara       |
| ----------------------------------------- | ---------- | --------- |
| Creu de dues pinzellades humides (porc)   | 1,9×       | 1,19×     |
| Creu (filbert)                            | 2,1×       | 1,49×     |
| Creu (espàtula)                           | —          | 0,95×     |
| Quatre passades més sobre la mateixa zona | 1,87×      | 1,21×     |
| Pic d'inici de pinzellada (filbert/rodó)  | 360/190 µm | 205/95 µm |

### Poca oclusió als marges

L'oclusió només enfosquia la llum ambient (≈ 19 % de la llum total) i arribava a 6 px (< 1 mm). Ara:

- arriba a ~20 px (3 mm) amb una caiguda suau, i els porus entre cerres hi pesen menys que el cos de la pinzellada;
- enfosqueix també la llum de farciment i la meitat de la principal (és una caixa de llum, no un punt);
- sobre la tela fa tot l'efecte (l'ombreta que envolta cada pinzellada), però dins la pintura només el 55 %: l'oli és
  translúcid i la llum s'escampa dins els solcs, i així la pinzellada es llegeix com un cos i no com un camp de forats;
- les ombres projectades de les crestes arriben a ~20 px amb llum rasant.

### Teles escanejades

Cinc teles a partir de mapes de desplaçament reals (fotogrametria CC0 de Poly Haven i ambientCG): lli cru, lli fi, tela
pesada, arpillera i paper per a oli. Es treu l'ondulació lenta del drap (una tela muntada és plana) amb un filtre
passa-alt que respecta la repetició del mosaic, i es normalitza. El shader del substrat les mostreja amb la mateixa
imprimació, absorció i imperfeccions que les generades, desplaçades segons la llavor de cada quadre.

### Panell

«Canvas & light» és un sol full darrere d'un sol botó del dock: textura, color de la imprimació, imperfeccions, llum,
relleu i format. El calaix de la dreta queda només per a les capes.

### Proves

Test nou al navegador amb GPU: dues pinzellades humides es creuen sobre una tela escanejada, el gruix a la creu queda
per sota d'1,4× el d'una sola pinzellada i la GPU i la CPU coincideixen (0,70 % de diferència mitjana). Paritat de la
pinzellada de referència: 1,68 %.

## Ronda 6 — l'impasto refet: pasta plàstica en lloc de bonys

La primera versió d'aquesta ronda (grumolls de pasta amb soroll) feia un gra de greix: bonys rodons apilats. S'ha
retirat de la pintura a l'oli; només el conserven les barres seques que de debò es desfan en molles (pastel a l'oli,
cera, `crumble`). Al mapa d'alçades es veien les causes de fons de l'aspecte de "bonys":

1. **Cada feix de pèls dipositava un cordill separat.** Dins d'un toc, crestes de 570 µm al costat de solcs de 130 µm
   cada 6–8 px, amb parets gairebé verticals. Sota el llum, fileres de perles i ombres fosques; a la tela, "espaguetis".
2. **El toc nou copiava el relleu de la capa seca de sota** (alçada = relleu vell + nou): bonys sobre bonys.
3. **El llum ressaltava cada bony com una gota** (reflexos per curvatura, purpurina del gra, oclusió dins la pintura).

L'oli és una pasta plàstica (té llindar de fluència): quan el pinzell l'arrossega queda estirada en la direcció del
moviment, el ventre del pinzell la pressiona en una làmina i els pèls només la pentinen. Mai no fa bonys rodons.

### Model nou

- **Pas de pasta** (`paste.wgsl`, nou, amb el bessó `CpuPipeline.paste`): sota el pinzell en moviment, el relleu humit
  s'estira al llarg de la trajectòria (filtre gaussià de ±4 px en la direcció dels pèls) i es pressiona de través
  segons l'eina (`press`: espàtula 0,9, sable 0,45, porc 0,3, pinzell sec 0,1). Treballa sobre la superfície total,
  de manera que la pasta fresca omple les valls d'una capa seca en lloc de copiar-les. Només es mou la part humida.
  On el pinzell gairebé no es mou (on es posa, on gira), aixafa la pasta en totes direccions i no deixa cap pila dreta.
- **Pont de pasta entre pèls:** un pèl carregat diposita una gota de pasta 1,6 vegades més ampla que ell mateix, i
  les gotes veïnes s'uneixen en una pel·lícula contínua. Quan el pinzell es buida, la gota es fa estreta i el traç es
  trenca en fils (pinzell sec).
- **Solcs dels pèls** limitats a 80 µm (abans 120).
- **Pinzell sec sobre crestes** només quan el pinzell està gairebé buit: un pinzell carregat omple els solcs.
- **Residu que no es pot aixecar** (10 µm): el difuminador i el drap arrosseguen i aprimen la pintura humida, però
  sempre deixen una taca, mai tela neta. Abans, tres passades del difuminador deixaven la tela nua.

### Llum

- Normals a dues escales: estries (×0,75, més Sobel perquè un píxel aïllat no faci gra) i cos de la pinzellada a
  3 i 6 px (×1,0).
- Fora els reflexos per curvatura (gotes brillants a cada bony). El gra de rugositat passa de 35 % a 12 %
  (purpurina), i l'oclusió dins la pintura passa del 55 % al 35 %.
- La llum s'escampa més dins la pasta gruixuda (_wrap_ de 0,2 a 0,4 entre 40 i 250 µm).

### Pendent

- L'espàtula fa una "safata": vora alçada, centre enfonsat i barres a cada lot. Ve del model de la fulla, no del pas
  de pasta, i ja hi era abans.
- Un pinzell que comença sobre un toc humit d'un altre color hi deixa una taca fosca on es posa (pinzell brut
  concentrat on s'amunteguen els pèls).

### Segona passada: menys plàstic, menys densitat

Encara semblava pintura de plàstic. Les causes:

- **Llum dins la pasta** (_wrap_ fins a 0,4). Feia que cada pinzellada brillés per dins, com la cera o el gel. Ara és
  0,06.
- **Brillantor llisa i ampla.** El vernís fresc baixava fins a una rugositat de 0,03, l'espàtula era de 0,12 i la
  finestra de l'estudi feia una taca de 2,4. Ara la rugositat mínima de la pintura és 0,22 i l'espàtula és 0,3.
  La pintura humida només es fa un 15 % més llisa (abans un 40 %), la finestra és 1,5 i el gra trenca el reflex a
  cada píxel (35 %).
- **Cos massa marcat.** Les normals a 3 i 6 px arrodonien cada toc com un coixí. Ara el cos pesa 0,45 i les estries
  dels pèls 1,0. El pas de pasta allisa menys al llarg del moviment (0,5 en lloc de 0,8).
- **Massa densitat.** El relleu visual baixa de ×3,5 a ×2,6. Vam provar d'allargar la llargada d'escampament de
  18 a 32 µm perquè les parts primes deixessin veure el fons. Però la tinta xinesa té els tons calibrats amb aquest
  mateix valor, així que es queda a 18.
- **La taca fosca on es posa el pinzell no era de color: era llum.** Els pèls s'amunteguen on aterren i aixecaven un
  pic de 780 µm, amb la pasta del voltant a 300 µm. Aquest pic projectava una ombra. Ara el pas de pasta té un
  llindar de fluència: la pasta que s'enlaira més de 45 µm per sobre de l'anell de 7 px del voltant s'esfondra un
  70 % per lot. Queda un petit llavi, com en un toc real.

L'espàtula encara fa la safata amb barres, que ve del model de la fulla. Allargar el filtre de pasta per a l'espàtula
(±12 px) no ho resol.

## Ronda 7 — els set sistemes, i la tinta xinesa de debò

Data: 2026-10-26. La col·lecció «Ink» era de plomes i retoladors; havia de ser **tinta xinesa** (水墨). Una
pel·lícula d'oli prima no s'hi assembla gens: la tinta és aigua que entra al paper, s'hi escampa per
capil·laritat i deixa el carbó enganxat a les fibres. Calia un sistema de fluids nou. A més, s'ha auditat
el motor sencer amb la llista de principis que ha passat l'usuari.

### Auditoria per sistema

| Sistema             | Què ha de simular                                                       | Abans                                                                                                    | Ara                                                                                                                                                                                                                                                       | Pendent                                                                                  |
| ------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Pigments**        | Mescla subtractiva, transparència, opacitat, concentració, contaminació | Kubelka–Munk de 3 bandes, capes òptiques (veladura / cobriment), poder cobrent per pigment, pinzell brut | + **Concentració** de la tinta: aigua del pinzell (`load.water`) i els **cinc tons** (焦浓重淡清), amb el sutge que cau més de pressa que no puja l'aigua. + Paleta **Sumi** (sutge de pi i d'oli, colors xinesos)                                        | Espectre complet (no 3 bandes); K i S separats per pigment                               |
| **Pinzells físics** | Fibres que es deformen i se separen, pressió, inclinació, càrrega       | Cerres amb molla, flocs, separació en pressionar, inclinació, punta + reserva                            | + Pinzells xinesos: cos que guarda molta aigua, **punta més fosca que el ventre** (un traç, molts tons), pèl que s'obre en assecar-se → **飞白**                                                                                                          | La inclinació només desplaça; el pinzell no gira sobre ell mateix                        |
| **Fluids**          | Difusió, capil·laritat, gravetat, evaporació, viscositat, tensió sup.   | Desplaçament de pasta humida, mescla humit sobre humit, anivellament; res per a líquids                  | **Nou sistema de rentat** (`stroke/wash.ts`, `wash_step` / `wash_lay`): capil·laritat per les fibres, **tensió superficial** al front (llindar), **viscositat** de la cola, **evaporació** (més ràpida a la vora), **gravetat** sobre el relleu del paper | Gravetat d'un full inclinat (ara el paper és pla); vessaments per sobre de la superfície |
| **Materials secs**  | Fricció, pols, adherència, desgast, deformació, partícules              | Gra (`tooth`), crestes, engrunes de cera, sense esgotar-se                                               | Sense canvis en aquesta ronda                                                                                                                                                                                                                             | Desgast de la punta al llarg del traç; pols de carbó que s'escampa fora del traç         |
| **Superfícies**     | Relleu del paper, absorció, rugositat, orientació de fibres, tela       | Teixits generats i escanejats, absorció per gesso, imperfeccions                                         | + **Paper xuan** cru i encolat: fibres llargues de líber en una estora (canal `a` del substrat = connectivitat de fibra), formació en núvol d'un full fet a mà, absorció alta (cru) o baixa (encolat)                                                     | Orientació global de les fibres (un full fet a mà té una direcció dominant)              |
| **Il·luminació**    | Microombres, reflexos, relleu, brillantor, canvis en assecar-se         | AO, ombres projectades, GGX + entorn, acabat per eina                                                    | + **Paper mullat** més fosc i translúcid, **bassal** que fa de mirall, tinta humida visible abans de fixar-se; la tinta fixada és una taca **sense relleu** (sense ombra de contacte)                                                                     | La tinta densa (焦墨) seca fa una lluïssor de cola una mica més marcada                  |
| **Interaccions**    | Rehumitejar, rascar, netejar, diluir, embrutar, fusionar, aixecar       | Draps, difuminador, espàtula que rasca, pinzell que s'embruta                                            | + **Diluir** i **fusionar** amb el **pinzell d'aigua**; pintar dins un rentat humit (humit sobre humit) fa floracions; la **tinta seca és permanent** (no es pot rehumitejar ni aixecar), com la real                                                     | Assecant / paper secant per aixecar tinta humida                                         |

### El model de la tinta

Estat per píxel (`canvas/WaterState.ts`, només la capa activa, no es desa ni entra a l'undo): aigua **W** (µm),
tinta en suspensió **S**, tinta ja atrapada que espera **F**, i el color (to massiu, poder cobrent) d'aquesta
tinta, tot en un sol texel `rgba32uint`. A cada pas (480 per segon de temps de document), una sola passada
(`wash_step.wgsl`) fa el flux i la fixació:

1. **Flux**: cada píxel intercanvia aigua amb els 8 veïns. Una fibra mullada pren aigua del
   veí més mullat en proporció a la diferència; una de seca només quan l'aigua del costat supera un llindar
   (tensió superficial), més baix sobre fibres ben connectades i en paper absorbent: per això el front avança
   en filaments. La cola alenteix la tinta densa; l'aigua estancada baixa cap als buits del paper. L'aigua que
   entra en paper sec hi porta poca tinta (les fibres la filtren): halo d'aigua més clar (水晕).
2. **Fixació**: evaporació i absorció cap al gruix del paper (més ràpides a la vora), tinta
   atrapada per les fibres (més on hi ha fibres llargues, més on l'aigua és prima), pigments minerals que es
   dipositen als buits (granulació). Quan s'asseca, tot el que queda es fixa.
3. Un cop per fotograma (`wash_lay.wgsl`), la tinta fixada passa a la pel·lícula normal com una **taca**: color per Kubelka–Munk sobre el que hi havia,
   cobertura total, gairebé gens d'alçada.

Tots els fons beuen tinta (`WASH.ABSORB_MIN`: fins i tot un fons encolat o amb gesso n'absorbeix) i tots tenen
un mapa de fibres sota la cola o el gesso, de manera que la tinta s'esfilagarsa també sobre tela o tauler; el
xuan cru continua sent el que més beu.

### Rendiment (ronda 8)

Abans, cada pas copiava la finestra d'aigua, la de tinta **i els plans de pintura** (color, alçada, físic) per
fer flux i fixació en dues passades: 8–12 cops per fotograma. Mesurat amb tres traços del pinzell de cabra
(80 px) en un Mac M: 34,6 ms per fotograma durant tot el rentat. Ara:

- **Una passada per pas** (flux + evaporació + fixació) amb la tessel·la de 16×16 i el seu anell a memòria de
  grup: cada veí es llegeix un cop, no 4–5.
- **Ping-pong** entre dues textures de mida completa (`water` / `spare`): cap còpia per pas.
- La tinta atrapada entra a la pel·lícula **un cop per fotograma** (KM és additiu per a un mateix pigment: posar
  t₁ i després t₂ és el mateix que t₁ + t₂), així que els plans de pintura només es copien un cop per fotograma.
- `wash_lay` recull els **límits del que encara és mullat** (atòmics per grup) i els llegeix de manera asíncrona:
  els passos es redueixen a la zona mullada (amb marge d'un píxel per pas des de la lectura) i el rentat
  s'acaba quan el paper és sec, no als 6 s fixos.

Resultat: 60 fps (el límit de la pantalla) pintant i rentant alhora, també amb un paibi de 340 px.

### Saturació i variació (ronda 8)

- Tinta més densa (`SOLIDS` 0,2, `HIDING` 0,1) i tons més separats (`inkStrength` cúbica): jiao és negre, zhong
  gris fosc, qing un vel.
- Els pèls es carreguen de manera desigual: punta més fosca que la panxa, **grups de pèls** i **pèls solts** amb
  tinta més densa → fils foscos i clars dins d'un mateix traç.
- Un pèl que s'asseca deixa tinta **densa i rascada** (`DRY_DENSE`): 飞白 fosc, no un vel pàl·lid.
- Sutge de pi i d'oli neutres (abans tiraven a lila i caqui pel ±1 de la regla del 1 %).

L'undo del traç es manté obert mentre la tinta encara corre; desfer, canviar de capa o carregar un altre
quadre acaba el rentat a l'instant.

### Errors trobats pel camí (mesurats)

- **Tot negre o tot pàl·lid**: la tinta es fixava en capes molt fines a cada pas i el model de capes
  Kubelka–Munk té un gruix mínim (t ≥ 1e-4): cada capa enfosquia de més. Ara s'acumula a F i s'afegeix a trams.
- **Contorn negre a totes les vores**: (a) la tinta fixada aixecava uns µm de relleu i la llum en dibuixava el
  graó amb ombra de contacte; (b) les vores es remullaven i s'assecaven a cada pas amb traces ínfimes, cadascuna
  enfosquida pel gruix mínim. Ara la taca no té relleu i les traces invisibles no es pinten.
- **La GPU no feia el mateix que el bessó de CPU**: l'aigua era half-float i els increments per pas
  (evaporació ~0,007 µm) es perdien sota la resolució. Ara és float32; perfil fixat CPU vs GPU d'un mateix traç:
  coincideixen dins del soroll del pinzell.

### Proves

`tests/unit/ink.test.ts`: la tinta no es perd (dins el 3 %), els tons segueixen l'aigua, el xuan cru escampa
més que l'encolat, la tinta seca no es mou amb aigua, l'aigua sobre tinta humida l'escampa, i les constants WGSL
coincideixen amb `stroke/wash.ts`.

## Ronda 9 — els medis es toquen

Data: 2026-10-27. Fins ara cada capa era una sola pel·lícula «sense memòria»: un llapis sobre oli humit, un pastel
sobre pastel o una tinta sobre cera feien el mateix que sobre la tela, perquè la pel·lícula no sabia de què era. Cada
píxel guarda ara el seu **aglutinant** a `phys.y` (abans hi havia la viscositat, que només era una funció de la
humitat): −1 pols solta (grafit, carbó), 0 oli secant, +1 cera (pastel a l'oli, ceres). Es barreja per massa on els
medis es troben. Cada eina té un `binder` i una `hardness`, i el que fa depèn de la pel·lícula que hi havia **abans de
la pinzellada** (`strokeBase`), perquè un pastel no s'enfonsi ni rellisqui sobre la seva pròpia capa fresca.
Bessó a `stroke/media.ts`.

### Què passa ara

| Trobada                          | Física                                                                | Al model                                                                                                                    |
| -------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Punta dura sobre pel·lícula tova | El llapis talla l'oli humit o el pastel i aparta la pasta (esgrafiat) | Solc que empeny la pel·lícula a les vores i n'arrenca engrunes (`SCRATCH_K`, `SCRATCH_LIFT`), segons duresa × tovor         |
| Barra seca sobre tou             | S'enfonsa: el gra de la tela ja no trenca el traç                     | La sequedat (`tooth`) es redueix fins a un 85 % segons la tovor de la pel·lícula de sota                                    |
| Grafit sobre cera / oli humit    | Rellisca: gairebé no marca                                            | `film_slip`: el traç no pren fins a un 90 %                                                                                 |
| Cera sobre cera gruixuda         | Saturació: el gra ja és ple, la barra llisca                          | Fins a un 50 % menys de traç a partir de ~20–120 µm de cera                                                                 |
| Oli sobre pastel                 | L'oli dissol la cera                                                  | La cera es remou dins la pintura nova com si fos humida (`WAX_SOLVE`)                                                       |
| Oli sobre carbó                  | La pintura humida s'endú la pols i s'embruta                          | La pols compta com a humida en recollir-la i en barrejar-la (`DUST_LIFT`); el blanc arrossegat surt gris                    |
| Pastel al cap de dies            | La cera no s'oxida: continua tova                                     | L'assecat s'atura a `WAX_TACK` (0,3) d'humitat sobre la cera                                                                |
| Tinta sobre cera o oli           | L'aigua no mulla la cera: rellisca a les vores i fa gotes             | El pinzell hi deixa un 15 % del líquid, l'aigua corre cap al paper obert i fa gotes (`WASH_BEAD`), la cera no fixa la tinta |

### Mesures (bessó CPU, alçada al mig del traç creuat)

| Escena                                | Alçada                      |
| ------------------------------------- | --------------------------- |
| 2H a través d'oli humit (porc pla)    | 105 → 66 µm (37 % de solc)  |
| 2H a través de pastel a l'oli         | 63 → 37 µm                  |
| 2H a través de pastel tou             | 150 → 82 µm                 |
| 2H sobre oli sec (3 dies)             | +2 µm de grafit, sense solc |
| Tinta fixada sobre cera / sobre paper | ~25 %                       |

A la GPU (Chrome, Mac M): el 2H porta el pastel de 46 a 24 µm, i la paritat GPU↔CPU d'una escena de pastel, llapis i
oli és de l'1,50 %. L'oli pur no canvia: amb aglutinant 0 i duresa 0 totes les fórmules noves donen el mateix que abans.

### Pendent

- Difuminar el carbó **fora** del traç: dins del traç el pinzell, el drap o el difuminador omplen el gra i l'enfosqueixen,
  però el que recullen no ho tornen a deixar sobre la tela neta (el pinzell net té el llindar de pinzell sec). Cal que la
  punta sàpiga que porta pols.
- El drap no esborra el carbó (el limita la conservació de massa per contacte).
- Els quadres desats abans d'aquesta ronda llegeixen totes les pel·lícules com a oli.
