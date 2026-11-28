# Arbio Design Contract

Version 0.1 · 28.11.2026 · für den Arbio-Track beim Big Berlin Hack

Dieser Contract beschreibt die Marke Arbio als Tokens und Komponenten, damit Claude Code oder ein Mensch die UI konsistent baut. Alle Werte sind live aus dem CSS von drei Arbio-Seiten ausgelesen, außer wo **[abgeleitet]** steht.

| Quelle | Was sie beiträgt |
| --- | --- |
| arbio.com | Primitive Farben, semantische Tokens hell und dunkel, Radien, Typo-Skala, Buttons |
| guest.arbio.com (früher app.arbio.com) | Arbios Design-System „Ark“ (`--ark-*`), Filter-Chips, Badges, Listing-Karten, Suchfeld |
| getportal.arbio.com | Produkt-UI mit KI-Chat: Vorschlags-Chips, wärmere Neutraltöne, Radius 10 px |

**[abgeleitet]** heißt: Arbio zeigt öffentlich keinen Wert dafür (zum Beispiel Statusfarben für Tickets). Der Wert passt zur Marke, ist aber meine Ergänzung.

---

## 1. Prinzipien

1. **Monochrom zuerst.** Fast alles ist Schwarz `#121212`, Weiß und Grau. Farbe ist knapp und bedeutet etwas.
2. **Ein Akzent: Lime `#DDF299`.** Nur für Hervorhebung: aktiver Zustand, neue Info, „das ist wichtig“. Nie für Fließtext, nie großflächig.
3. **Flach statt Schatten.** Ebenen entstehen durch Flächenfarben (`raised`, `soft`, `tint`), nicht durch Schatten. Schatten gibt es nicht.
4. **Mono-Labels in Versalien.** Kleine Labels, Buttons und Metadaten in Monument Grotesk Mono, uppercase. Inhalte in der Grotesk.
5. **Ruhige Größen.** Display-Schrift nur in Regular (400). Hierarchie über Größe, nicht über Fettung.
6. **Ton:** warm, kurz, gastfreundlich. „Du bist willkommen.“ Gäste werden auf Deutsch geduzt.

---

## 2. Farbe

### 2.1 Primitive (aus `:root` von arbio.com und `.ark` von guest.arbio.com)

| Token | Wert | Hinweis |
| --- | --- | --- |
| `color.brand` | `#DDF299` | Lime, einziger Akzent |
| `color.dark.100` | `#121212` | Haupt-Schwarz |
| `color.dark.80` | `#161616` | |
| `color.dark.60` | `#212121` | |
| `color.dark.40` | `#2C2C2C` | |
| `color.dark.20` | `#2F2F2F` | |
| `color.dark.10` | `#303030` | |
| `color.light.100` | `#FFFFFF` | |
| `color.light.80` | `#F3F3F3` | Standard-Sekundärfläche |
| `color.light.60` | `#E2E2E2` | |
| `color.light.20` | `#939393` | Muted-Text |
| `color.dark.alpha.10` | `rgba(18,18,18,.10)` | Divider auf Hell |
| `color.dark.alpha.4` | `rgba(18,18,18,.04)` | Tint |
| `color.light.alpha.10` | `rgba(255,255,255,.10)` | Divider auf Dunkel |
| `color.overlay` | `rgba(18,18,18,.70)` | Badge auf Foto (guest.arbio.com) |
| `color.warm.900` | `#0F0F0F` | nur Portal |
| `color.warm.100` | `#ECECEA` | nur Portal, Secondary-Button |
| `color.warm.50` | `#F1F1EE` | nur Portal, Vorschlags-Chip |

### 2.2 Semantische Tokens (Ark-Benennung)

| Semantik | Light | Dark | Wofür |
| --- | --- | --- | --- |
| `bg.default` | `light.100` | `dark.100` | Seitenhintergrund |
| `bg.secondary` | `light.80` | `dark.60` | Sektionen, Sidebar |
| `bg.raised` | `light.80` | `dark.80` | Karten auf `bg.default` |
| `bg.soft` | `light.60` | `dark.40` | Bild-Platzhalter, deaktivierte Flächen |
| `bg.tint` | `dark.alpha.4` | `light 5 %` | Hover, ausgewählte Zeile |
| `bg.inverse` | `dark.100` | `light.100` | Primär-Button, aktiver Chip |
| `bg.highlight` | `brand` | `brand` | Akzent-Badge, neue Info |
| `text.default` | `dark.100` | `light.100` | Fließtext |
| `text.subtle` | `dark.100` 60 % | `light.20` | Sekundärtext |
| `text.muted` | `light.20` | `light.60` | Metadaten, Platzhalter |
| `text.inverse` | `light.100` | `dark.100` | Text auf `bg.inverse` |
| `text.on-brand` | `dark.100` | `dark.100` | Text auf Lime, immer dunkel |
| `divider.subtle` | `dark.alpha.10` | `light 15 %` | Standardlinie |
| `divider.medium` | `dark` 20 % | `light` 20 % | |
| `divider.emphasis` | `dark` 30 % | `light` 30 % | |
| `divider.strong` | `dark` 40 % | `light` 40 % | Fokus-Rahmen Input |

### 2.3 Status-Farben **[abgeleitet]**

Arbio zeigt keine Statusfarben öffentlich. Für Tickets und Dringlichkeit brauchst du sie. Regel: Status immer als Punkt oder schmale Fläche plus Text, nie als großer bunter Block.

| Token | Fläche (Light) | Text/Punkt | Bedeutung |
| --- | --- | --- | --- |
| `status.urgent` | `#FDE8E6` | `#B42318` | Urgent, sofort |
| `status.high` | `#FFF1DB` | `#B54708` | High, innerhalb 2 h |
| `status.medium` | `#F3F3F3` | `#121212` | Medium, selber Arbeitstag |
| `status.low` | `#F3F3F3` | `#939393` | Low, 24 h |
| `status.done` | `#E8F5E0` | `#2E7D32` | bestätigt behoben |
| `status.new` | `#DDF299` | `#121212` | neu, ungelesen, „das System hat etwas geändert“ |

Dark: Flächen mit 15 % Deckkraft der Textfarbe auf `dark.100`, Text eine Stufe heller.

---

## 3. Typografie

### 3.1 Familien

| Rolle | Arbio nutzt | Frei verfügbarer Ersatz für den Hack |
| --- | --- | --- |
| `font.display` | Neue Haas Grotesk Display (Haas Grot Disp), 400/500 | **Inter Tight** oder Inter Display (Google Fonts) |
| `font.sans` | Inter Variable | **Inter** (identisch) |
| `font.mono` | ABC Monument Grotesk Mono | **JetBrains Mono** (das Portal nennt es selbst als Fallback) oder Geist Mono |

Haas Grotesk und Monument Grotesk sind kommerziell lizenziert, deshalb Ersatz. Auf guest.arbio.com ist die Display-Schrift auch die Body-Schrift.

### 3.2 Typo-Klassen (gemessen)

| Klasse | Familie | Größe / Zeilenhöhe | Gewicht | Extra | Beispiel bei Arbio |
| --- | --- | --- | --- | --- | --- |
| `display-xl` | display | 44 / 44 px | 400 | | Städtenamen auf guest.arbio.com |
| `display-l` | display | 40 / 38 px (0.94) | 400 | | „Du bist willkommen.“ |
| `heading-1` | display | 32 / 42 px (1.3) | 400 | | Sektionstitel arbio.com |
| `heading-2` | display | 24 / 29 px (1.2) | 400 | | Kartentitel, Feature-Titel |
| `heading-3` | display | 20 / 22 px (1.1) | 400 | | Listing-Titel |
| `lead` | display | 18 / 25 px (1.4) | 400 | | Intro-Text |
| `body` | sans | 16 / 24 px | 400 | | Fließtext |
| `body-sm` | sans | 14 / 21 px | 400 | | Beschreibungen |
| `body-sm-strong` | display | 14 / 21 px | 500 | `tabular-nums` | Preise „€89“ |
| `caption` | sans | 12 / 16 px | 400 | | Fußzeile |
| `label-l` | mono | 14 / 20 px | 400 | uppercase | Buttons, Navigation |
| `label-m` | mono | 12 / 12 px | 400 | uppercase | Filter-Chips, Eyebrows |
| `label-s` | mono | 11 / 11 px | 400 | uppercase | Feld-Labels, Badges |

Kein Fett über 500. Kein Letter-Spacing (Arbio nutzt `normal`).

---

## 4. Raum, Form, Bewegung

### 4.1 Spacing (Basis 4 px, Tailwind `--spacing: .25rem`)

| Token | Wert | Typische Nutzung |
| --- | --- | --- |
| `space.1` | 4 px | Icon zu Text |
| `space.2` | 8 px | Chip-Innenabstand vertikal, Badge-Abstand |
| `space.3` | 12 px | Chip horizontal, kleine Lücken |
| `space.4` | 16 px | Button horizontal, Standard-Gap |
| `space.5` | 20 px | Karten-Innenabstand mobil |
| `space.6` | 24 px | Karten-Innenabstand Desktop |
| `space.8` | 32 px | Pill-Button horizontal, Abstand zwischen Gruppen |
| `space.12` | 48 px | |
| `space.16` | 64 px | Sektionsabstand (gemessen auf arbio.com) |

### 4.2 Radius

| Token | Wert | Nutzung |
| --- | --- | --- |
| `radius.md` | 6 px | kleine Inputs |
| `radius.lg` | 8 px | **Standard:** Buttons, Chips, Badges |
| `radius.portal` | 10 px | Portal-Buttons und Vorschlags-Chips |
| `radius.xl` | 12 px | Suchfeld-Segmente, Panels |
| `radius.2xl` | 16 px | Modals |
| `radius.card` | 20 px | **Karten** |
| `radius.3xl` | 24 px | große Bild-Container |
| `radius.pill` | 9999 px | Sprach-Toggle, Pill-Buttons |

### 4.3 Rahmen und Ebenen

- Rahmen: meist keiner. Wenn nötig `1px solid divider.subtle`.
- Portal nutzt `1px solid rgba(0,0,0,.07)` für feine Kanten.
- Schatten: **keine**. Ebenen über `bg.raised`, `bg.soft`, `bg.tint`.
- Blur: `12px` für Overlays auf Fotos.

### 4.4 Bewegung

| Token | Wert |
| --- | --- |
| `motion.duration` | 150 ms |
| `motion.ease` | `cubic-bezier(.4,0,.2,1)` |
| `motion.ease-out` | `cubic-bezier(0,0,.2,1)` |

### 4.5 Container

`xs 20rem` · `md 28rem` · `xl 36rem` · `2xl 42rem` · `3xl 48rem` · `5xl 64rem` · `7xl 80rem`

---

## 5. Logo

Wortmarke „arbio“ mit A-Bildmarke, aus dem Header von arbio.com. Füllt mit `currentColor`, also färbt es sich mit `text.default` oder `text.inverse`. Datei: [arbio-logo.svg](/mnt/project-files/arbio-track/arbio-logo.svg)

```svg
<svg fill="none" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 693 228" aria-label="arbio"><path d="M236.04 61.805v26.818h.624c9.667-15.592 26.506-28.69 48.023-28.69 4.678 0 7.172.624 10.291 1.872v24.323h-.936c-3.742-1.247-6.237-1.56-11.226-1.56-24.947 0-46.776 18.711-46.776 48.959v89.498h-25.259V61.805z" fill="currentColor"/><path d="M394.486 227.701c-21.829 0-37.733-7.796-50.83-25.883h-.624v21.205h-25.259V.059h25.259v84.82h.624c12.162-16.528 28.377-26.819 51.765-26.819 40.851 0 68.605 31.184 68.605 84.821 0 51.765-25.883 84.82-69.54 84.82m-1.871-21.205c30.872 0 45.528-26.819 45.528-63.304 0-36.173-14.656-63.615-45.217-63.615-35.237 0-51.453 28.689-51.453 63.615 0 36.174 16.839 63.304 51.142 63.304" fill="currentColor"/><path d="M487.824 223.023V61.803h25.259v161.22zm0-191.78V.058h25.259v31.183z" fill="currentColor"/><path d="M615.026 227.388c-48.023 0-77.96-38.044-77.96-84.82s29.937-84.82 77.96-84.82c48.335 0 77.648 38.044 77.648 84.82s-29.313 84.82-77.648 84.82m0-21.205c34.302 0 51.765-28.065 51.765-63.615s-17.463-63.927-51.765-63.927-52.077 28.378-52.077 63.927 17.775 63.615 52.077 63.615" fill="currentColor"/><path d="M155.559 145.945v77.019h26.04v-96.609L105.153 0H76.461L0 126.355v96.609h26.04v-77.019zM31.133 123.176l59.403-98.794h.527l59.403 98.809H31.133z" fill="currentColor"/></svg>
```

Regeln: Höhe im Header 20 bis 24 px. Mindestabstand rundum = Höhe des „a“. Nie auf Lime-Fläche in Lime, nie verzerren. Das Logo gehört Arbio. Im README vermerken, dass es nur für den Hackathon-Track verwendet wird.

---

## 6. Komponenten-Contracts

Format pro Komponente: Anatomie, Varianten, Tokens, Zustände. Die Werte sind gemessen, außer bei **[abgeleitet]**.

### 6.1 Button

```yaml
Button:
  anatomy: [label, icon?]
  font: label-l          # mono 14/20 uppercase
  height: { sm: 32px, md: 40px }
  padding-x: { sm: space.3, md: space.4 }
  radius: radius.lg      # 8px
  gap: space.2
  variants:
    primary:   { bg: bg.inverse,   fg: text.inverse }      # „Book a demo“
    secondary: { bg: light.60,     fg: text.default }      # „Login“, „Menu“
    tertiary:  { bg: bg.default,   fg: text.default }      # „Learn more“ auf grauer Fläche
    highlight: { bg: bg.highlight, fg: text.on-brand }     # [abgeleitet] nur 1x pro Ansicht
    pill:      { bg: bg.inverse,   fg: text.inverse, radius: radius.pill, padding-x: space.8 }  # guest.arbio.com
  states:
    hover:    bg.tint über der Fläche (helle Buttons) bzw. dark.80 (primary)
    focus:    outline 2px divider.strong, offset 2px   # [abgeleitet]
    disabled: fg text.disabled, kein Hover
```

### 6.2 Filter-Chip / Segment

```yaml
Chip:
  font: label-m          # mono 12 uppercase
  height: 32px
  padding-x: space.3
  radius: radius.lg
  states:
    default:  { bg: bg.secondary, fg: text.default }
    selected: { bg: bg.inverse,   fg: text.inverse }
  count?: nach dem Label in text.muted   # „BERLIN 119“
```

### 6.3 Badge / Tag

```yaml
Badge:
  font: label-s          # mono 11 uppercase
  padding: 4px 8px
  radius: radius.lg
  variants:
    brand:   { bg: bg.highlight, fg: text.on-brand }   # „APARTMENT“
    inverse: { bg: bg.inverse,   fg: text.inverse }
    neutral: { bg: bg.secondary, fg: text.default }
    overlay: { bg: color.overlay, fg: light.100, padding: 6px 8px }  # auf Fotos
    status:  { bg: status.*.fläche, fg: status.*.text, dot: 6px }    # [abgeleitet]
```

### 6.4 Karte

```yaml
Card:
  radius: radius.card    # 20px
  bg: bg.raised          # oder bg.default auf grauer Sektion
  border: none
  shadow: none
  padding: { mobile: space.5, desktop: space.6 }
  media?: oben, gleicher Radius, bg.soft als Platzhalter
  title: heading-2 oder heading-3
  meta: label-s in text.muted
```

### 6.5 Suchfeld / Input

```yaml
Field:
  anatomy: [label, value, icon?]
  label: label-s in text.muted     # „WONACH SUCHST DU“, „REISEDATEN“
  value: display 15–16px in text.default
  container: { radius: radius.xl, padding: 10px 16px, bg: transparent, border: none }
  group: Segmente nebeneinander, getrennt durch divider.subtle
  focus: bg.tint, Rahmen divider.strong   # [abgeleitet]
```

### 6.6 Sprach- oder Modus-Toggle

```yaml
Toggle:
  height: 24px
  padding-x: 7px
  radius: radius.pill
  font: label-s
  active:   { bg: bg.inverse, fg: text.inverse }
  inactive: { bg: transparent, fg: text.muted }
```

### 6.7 Vorschlags-Chip (KI) aus dem Portal

```yaml
SuggestionChip:
  font: display 11–14px, normal case
  padding: 8px 16px
  radius: radius.portal  # 10px
  bg: warm.50            # #F1F1EE (alternativ bg.secondary)
  fg: text.default
  use: Antwortvorschläge im Copilot, „Frag mich etwas“-Starter
```

### 6.8 Chat-Nachricht **[abgeleitet aus Portal-Chat und Ark-Tokens]**

```yaml
Message:
  max-width: 72%
  padding: space.3 space.4
  radius: radius.xl, die Ecke zur Absenderseite radius.md
  font: body-sm
  meta: label-s in text.muted (Absender · Uhrzeit · Kanal)
  variants:
    guest: { bg: bg.secondary, align: left }
    team:  { bg: bg.inverse, fg: text.inverse, align: right }
    ai:    { bg: bg.default, border: 1px divider.subtle, align: right, label: „AUTO“ als Badge neutral }
    draft: { bg: bg.highlight, fg: text.on-brand, border: dashed divider.strong }  # Vorschlag, noch nicht gesendet
```

### 6.9 Kanal-Badge **[abgeleitet]**

Monochrom halten, Unterschied über Text, nicht über Markenfarben der Portale.

```yaml
ChannelBadge:
  base: Badge.neutral
  labels: { airbnbOfficial: AIRBNB, bookingcom: BOOKING, expedia: EXPEDIA, homeaway: VRBO, direct: DIREKT, phone: TELEFON }
```

### 6.10 Ticket-Karte (Case) **[abgeleitet]**

```yaml
TicketCard:
  base: Card mit radius.xl und padding space.4   # dichter als Marketing-Karten
  header: [StatusBadge, ScopeBadge, Zeit seit Eröffnung in label-s]
  title: heading-3
  body: body-sm, max 2 Zeilen
  owner: OwnerChip (Team + Person im Dienst)
  footer: offene Aufgaben „2 von 4 erledigt“ in label-s, Fortschrittsbalken 2px
  changed: wenn das System den Fall geändert hat → linker Rand 3px brand + Hinweis „Automatisch angepasst, weil …“
  scope labels: RESERVIERUNG · WOHNUNG · GEBÄUDE · MEHRERE
```

### 6.10b Gast-Roadmap (Fall-Tracking) **[abgeleitet]**

Die Gastsicht auf einen Fall, wie eine Paketverfolgung. Keine Teamnamen, keine Kosten.

```yaml
GuestRoadmap:
  steps: [Gemeldet, Ursache geklärt, Hilfe unterwegs, Behoben, Von dir bestätigt]
  step:
    dot: 10px; done = bg.inverse; current = brand mit Rand dark.100; next = divider.medium (Ring)
    line: 2px, done = bg.inverse, offen = divider.subtle
    title: body-sm, current in text.default, andere text.subtle
    time: label-s, tabular-nums ("HEUTE 16:00 BIS 16:30")
  now-card:              # unter dem aktuellen Schritt
    bg: bg.highlight, fg: text.on-brand, radius: radius.xl, padding: space.4
    content: "Was du jetzt tun kannst" + Überbrückung (z. B. Heizlüfter liegt im Flurschrank)
  changed: wenn das Zeitfenster sich ändert → alte Zeit durchgestrichen in text.muted, neue Zeit daneben
  layouts: vertikal auf dem Handy, horizontal ab 640px
  channel: Airbnb/Booking als Text-Nachricht mit gleicher Reihenfolge, Direkt als diese Karte
```

### 6.10c Spur-Label im Fallplan **[abgeleitet]**

```yaml
TrackLabel:
  values: { mitigate: ÜBERBRÜCKEN, repair: REPARIEREN }
  base: Badge
  mitigate: brand     # zuerst, schnell, gastwirksam
  repair: neutral     # intern, kann dauern
```

### 6.11 Owner-Chip **[abgeleitet]**

```yaml
OwnerChip:
  anatomy: [avatar 20px rund mit Initialen, Team-Label, Name]
  avatar: bg.inverse, fg text.inverse, label-s
  team: label-s in text.muted   # GUEST COMM · PROPERTY MGMT · CLEANING
  name: body-sm
```

### 6.12 Zeitleisten-Eintrag **[abgeleitet]**

```yaml
TimelineItem:
  time: label-m, tabular-nums, text.muted, Spalte 56px
  dot: 8px, text.default; neu = brand mit Rand dark.100
  line: 1px divider.subtle
  title: body-sm in text.default
  detail: caption in text.subtle
```

### 6.13 Divider, Leer-Zustand, Panel

- **Divider:** `1px divider.subtle`, auf Dunkel `light.alpha.10`.
- **Leer-Zustand:** `label-m` Eyebrow plus `heading-3` plus ein Satz `body-sm` in `text.subtle`, optional ein `tertiary`-Button.
- **Panel / Sidebar:** `bg.secondary`, `radius.xl` oder randlos, Innenabstand `space.4`.

---

## 7. Copy-Regeln

- Gast: duzen, kurz, konkret, immer mit Zeitfenster. „Ein Techniker kommt heute zwischen 16:00 und 16:30.“
- Team-UI: Labels in Mono-Versalien, maximal drei Wörter. „FALL ÖFFNEN“, „AN TEAM GEBEN“.
- Keine Ausrufezeichen, keine Emojis in der UI.

---

## 8. Code: CSS-Variablen und Tailwind v4

```css
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;500&family=Inter+Tight:wght@400;500&family=JetBrains+Mono:wght@400&display=swap");

:root {
  /* Primitive */
  --color-brand: #ddf299;
  --color-dark-100: #121212; --color-dark-80: #161616; --color-dark-60: #212121; --color-dark-40: #2c2c2c;
  --color-light-100: #ffffff; --color-light-80: #f3f3f3; --color-light-60: #e2e2e2; --color-light-20: #939393;
  --color-dark-alpha-10: rgba(18,18,18,.10); --color-dark-alpha-4: rgba(18,18,18,.04);

  /* Semantik Light */
  --bg-default: var(--color-light-100);
  --bg-secondary: var(--color-light-80);
  --bg-raised: var(--color-light-80);
  --bg-soft: var(--color-light-60);
  --bg-tint: var(--color-dark-alpha-4);
  --bg-inverse: var(--color-dark-100);
  --bg-highlight: var(--color-brand);
  --text-default: var(--color-dark-100);
  --text-subtle: color-mix(in srgb, var(--color-dark-100) 60%, var(--color-light-100));
  --text-muted: var(--color-light-20);
  --text-inverse: var(--color-light-100);
  --text-on-brand: var(--color-dark-100);
  --divider-subtle: var(--color-dark-alpha-10);
  --divider-strong: color-mix(in srgb, var(--color-dark-100) 40%, transparent);

  /* Status [abgeleitet] */
  --status-urgent-bg: #fde8e6; --status-urgent-fg: #b42318;
  --status-high-bg: #fff1db;   --status-high-fg: #b54708;
  --status-done-bg: #e8f5e0;   --status-done-fg: #2e7d32;

  /* Typo */
  --font-display: "Inter Tight", "Neue Haas Grotesk Display Pro", system-ui, sans-serif;
  --font-sans: "Inter", system-ui, sans-serif;
  --font-mono: "JetBrains Mono", "ABC Monument Grotesk Mono", ui-monospace, monospace;

  /* Form */
  --radius-md: 6px; --radius-lg: 8px; --radius-portal: 10px; --radius-xl: 12px;
  --radius-2xl: 16px; --radius-card: 20px; --radius-3xl: 24px; --radius-pill: 9999px;
  --ease: cubic-bezier(.4,0,.2,1); --duration: 150ms;
}

[data-theme="dark"] {
  --bg-default: var(--color-dark-100);
  --bg-secondary: var(--color-dark-60);
  --bg-raised: var(--color-dark-80);
  --bg-soft: var(--color-dark-40);
  --bg-tint: color-mix(in srgb, var(--color-light-100) 5%, transparent);
  --bg-inverse: var(--color-light-100);
  --text-default: var(--color-light-100);
  --text-subtle: var(--color-light-20);
  --text-muted: var(--color-light-60);
  --text-inverse: var(--color-dark-100);
  --divider-subtle: color-mix(in srgb, var(--color-light-100) 15%, transparent);
  --divider-strong: color-mix(in srgb, var(--color-light-100) 40%, transparent);
}
```

```css
/* Tailwind v4: in app/globals.css nach den Variablen oben */
@import "tailwindcss";
@theme inline {
  --color-bg: var(--bg-default);
  --color-bg-secondary: var(--bg-secondary);
  --color-bg-raised: var(--bg-raised);
  --color-bg-soft: var(--bg-soft);
  --color-bg-tint: var(--bg-tint);
  --color-inverse: var(--bg-inverse);
  --color-brand: var(--bg-highlight);
  --color-fg: var(--text-default);
  --color-fg-subtle: var(--text-subtle);
  --color-fg-muted: var(--text-muted);
  --color-fg-inverse: var(--text-inverse);
  --color-divider: var(--divider-subtle);
  --font-display: var(--font-display);
  --font-sans: var(--font-sans);
  --font-mono: var(--font-mono);
  --radius-lg: var(--radius-lg);
  --radius-xl: var(--radius-xl);
  --radius-card: var(--radius-card);
  --text-display-xl: 2.75rem; --text-display-xl--line-height: 1;
  --text-display-l: 2.5rem;   --text-display-l--line-height: .94;
  --text-h1: 2rem;            --text-h1--line-height: 1.3;
  --text-h2: 1.5rem;          --text-h2--line-height: 1.2;
  --text-h3: 1.25rem;         --text-h3--line-height: 1.1;
  --text-lead: 1.125rem;      --text-lead--line-height: 1.4;
  --text-label-l: .875rem;    --text-label-l--line-height: 1.43;
  --text-label-m: .75rem;     --text-label-m--line-height: 1;
  --text-label-s: .6875rem;   --text-label-s--line-height: 1;
}
```

Beispiel Primär-Button in Tailwind:
`h-10 px-4 rounded-lg bg-inverse text-fg-inverse font-mono text-label-l uppercase`

Beispiel Karte:
`rounded-card bg-bg-raised p-5 md:p-6`
