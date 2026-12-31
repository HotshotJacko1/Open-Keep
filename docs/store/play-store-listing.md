# Google Play listing

**Status:** English, Spanish, French, German, Portuguese and Arabic went live on Google Play on 28 December 2026.
Indonesian and Hebrew aren't in Play Console yet. Translated by AI from the English below;
no native speaker has read it.

Before that, Play's listing was in English only, although 13% of its visitors use a phone in Indonesian and about 14% in Spanish,
French, Portuguese or German (29 November to 26 December 2026).

- **Limits:** name 30 characters, short description 80, full description 4,000. `src/i18n/store-listing.test.ts` checks them.
- **Google Keep** is named once, as something to import from. That is the wording the growth plan calls safe; the
  comparison in the earlier English text ("Unlike Google Keep …") is left out.
- **Where to paste:** Play Console → Grow users → Store presence → Store listings → Default store listing → Edit →
  language menu → Manage languages. Paste Spanish into all three of its Play languages, because most Spanish-speaking
  visitors use the United States or Latin America one.
- **Indonesian and Hebrew** should go live with 6.9.0, the first version on Play with either in the app (Play has 6.7.0;
  6.8.0, which added Hebrew, was App Store only).
- **Screenshots** are still the English ones in every language.
- F-Droid reads `fastlane/metadata/android/<language>/` instead, and publishes whatever is there at the next release tag.
  These texts aren't there yet.

## English (en-GB)

The text the others are translated from. Their short descriptions follow an earlier English one, which said "your own sync"
instead of "cloud sync". The App Store has its own version, with no other companies' names:
[app-store-listing.md](app-store-listing.md).

### Name

Open Keep: Private notes

### Short description

Open source notes app with checklists, encryption, app lock & cloud sync.

### Full description

Open Keep is a simple, private notes app for people who want full control over their data. No account needed and no personal data collection: just your notes, stored how and where you choose.

Write notes and checklists, lock them with a PIN or your fingerprint, and keep them in sync across your devices with the storage you already use.

Features:

• Notes and checklists with labels, colours, images and pinning
• Reminders, once or repeating
• Home screen widgets: add, read and tick off notes
• App Lock with a PIN, fingerprint or face
• 256-bit AES encryption
• Optional sync with Google Drive, Dropbox, OneDrive, your own WebDAV server (such as Nextcloud) or a folder on your device
• Import your notes from Google Keep or Markdown files
• Export everything at any time, in standard Markdown (.md) files
• Open source: anyone can check how it works

Privacy:

• We can't see your notes
• They stay on your device unless you turn on sync
• No ads

Your notes. Your storage. Your control.

## Indonesian (id)

### Name

Open Keep: Catatan pribadi

### Short description

Catatan & checklist open source: enkripsi, kunci aplikasi, dan sinkronisasi

### Full description

Open Keep adalah aplikasi catatan yang sederhana dan privat bagi Anda yang ingin memegang kendali penuh atas data sendiri. Tanpa akun dan tanpa pengumpulan data pribadi: hanya catatan Anda, disimpan dengan cara dan di tempat yang Anda pilih.

Tulis catatan dan checklist, kunci dengan PIN atau sidik jari, dan sinkronkan di semua perangkat Anda dengan penyimpanan yang sudah Anda gunakan.

Fitur:

• Catatan dan checklist dengan label, warna, gambar, dan sematan
• Pengingat, sekali atau berulang
• Widget layar utama: tambah, baca, dan centang catatan
• Kunci Aplikasi dengan PIN, sidik jari, atau wajah
• Enkripsi AES 256-bit
• Sinkronisasi opsional dengan Google Drive, Dropbox, OneDrive, server WebDAV Anda sendiri (seperti Nextcloud), atau folder di perangkat Anda
• Impor catatan Anda dari Google Keep atau file Markdown
• Ekspor semuanya kapan saja, dalam file Markdown (.md) standar
• Open source: siapa pun dapat memeriksa cara kerjanya

Privasi:

• Kami tidak dapat melihat catatan Anda
• Catatan tetap berada di perangkat Anda kecuali Anda mengaktifkan sinkronisasi
• Tanpa iklan

Catatan Anda. Penyimpanan Anda. Kendali Anda.

## Spanish (es-ES, es-419, es-US)

### Name

Open Keep: Notas privadas

### Short description

Notas y listas de código abierto con cifrado, bloqueo y tu propia sincronización

### Full description

Open Keep es una app de notas sencilla y privada para quienes quieren tener el control total de sus datos. Sin cuenta y sin recopilación de datos personales: solo tus notas, guardadas como y donde tú elijas.

Escribe notas y listas, bloquéalas con un PIN o tu huella y mantenlas sincronizadas en todos tus dispositivos con el almacenamiento que ya usas.

Funciones:

• Notas y listas de verificación con etiquetas, colores, imágenes y notas fijadas
• Recordatorios, una sola vez o periódicos
• Widgets para la pantalla de inicio: añade, lee y marca notas
• Bloqueo de la app con PIN, huella o rostro
• Cifrado AES de 256 bits
• Sincronización opcional con Google Drive, Dropbox, OneDrive, tu propio servidor WebDAV (como Nextcloud) o una carpeta de tu dispositivo
• Importa tus notas de Google Keep o de archivos Markdown
• Exporta todo cuando quieras, en archivos Markdown (.md) estándar
• Código abierto: cualquiera puede comprobar cómo funciona

Privacidad:

• No podemos ver tus notas
• Se quedan en tu dispositivo salvo que actives la sincronización
• Sin anuncios

Tus notas. Tu almacenamiento. Tu control.

## French (fr-FR, fr-CA)

### Name

Open Keep : Notes privées

### Short description

Notes et listes open source : chiffrement, verrouillage et votre propre synchro

### Full description

Open Keep est une application de notes simple et privée, pour celles et ceux qui veulent garder le contrôle total de leurs données. Sans compte et sans collecte de données personnelles : juste vos notes, conservées comme et où vous le souhaitez.

Rédigez des notes et des listes, verrouillez-les avec un code PIN ou votre empreinte, et gardez-les synchronisées sur tous vos appareils avec le stockage que vous utilisez déjà.

Fonctionnalités :

• Notes et listes à cocher avec libellés, couleurs, images et épinglage
• Rappels, ponctuels ou répétés
• Widgets pour l'écran d'accueil : ajoutez, lisez et cochez vos notes
• Verrouillage de l'app par code PIN, empreinte ou visage
• Chiffrement AES 256 bits
• Synchronisation facultative avec Google Drive, Dropbox, OneDrive, votre propre serveur WebDAV (comme Nextcloud) ou un dossier de votre appareil
• Importez vos notes depuis Google Keep ou des fichiers Markdown
• Exportez tout à tout moment, en fichiers Markdown (.md) standard
• Open source : chacun peut vérifier son fonctionnement

Confidentialité :

• Nous ne pouvons pas voir vos notes
• Elles restent sur votre appareil, sauf si vous activez la synchronisation
• Aucune publicité

Vos notes. Votre stockage. Votre contrôle.

## German (de-DE)

### Name

Open Keep: Private Notizen

### Short description

Open-Source-Notizen und Checklisten mit Verschlüsselung, App-Sperre und Sync

### Full description

Open Keep ist eine einfache, private Notiz-App für alle, die die volle Kontrolle über ihre Daten behalten möchten. Kein Konto und keine Erfassung personenbezogener Daten: nur deine Notizen, gespeichert wie und wo du willst.

Schreibe Notizen und Checklisten, sperre sie mit PIN oder Fingerabdruck und halte sie auf all deinen Geräten synchron, mit dem Speicher, den du schon nutzt.

Funktionen:

• Notizen und Checklisten mit Labels, Farben, Bildern und Anpinnen
• Erinnerungen, einmalig oder wiederkehrend
• Widgets für den Startbildschirm: Notizen hinzufügen, lesen und abhaken
• App-Sperre mit PIN, Fingerabdruck oder Gesicht
• AES-Verschlüsselung mit 256 Bit
• Optionale Synchronisierung mit Google Drive, Dropbox, OneDrive, deinem eigenen WebDAV-Server (z. B. Nextcloud) oder einem Ordner auf deinem Gerät
• Notizen aus Google Keep oder Markdown-Dateien importieren
• Alles jederzeit exportieren, als standardmäßige Markdown-Dateien (.md)
• Open Source: Jeder kann nachprüfen, wie die App funktioniert

Datenschutz:

• Wir können deine Notizen nicht sehen
• Sie bleiben auf deinem Gerät, solange du die Synchronisierung nicht einschaltest
• Keine Werbung

Deine Notizen. Dein Speicher. Deine Kontrolle.

## Portuguese (pt-BR)

### Name

Open Keep: Notas privadas

### Short description

Notas e listas de código aberto com criptografia, bloqueio e sincronização

### Full description

O Open Keep é um app de notas simples e privado para quem quer ter controle total sobre os próprios dados. Sem conta e sem coleta de dados pessoais: apenas suas notas, guardadas como e onde você escolher.

Escreva notas e listas, bloqueie-as com um PIN ou sua impressão digital e mantenha tudo sincronizado entre seus dispositivos com o armazenamento que você já usa.

Recursos:

• Notas e listas de verificação com marcadores, cores, imagens e notas fixadas
• Lembretes, únicos ou recorrentes
• Widgets para a tela inicial: adicione, leia e marque notas
• Bloqueio do app com PIN, impressão digital ou rosto
• Criptografia AES de 256 bits
• Sincronização opcional com Google Drive, Dropbox, OneDrive, seu próprio servidor WebDAV (como o Nextcloud) ou uma pasta do dispositivo
• Importe suas notas do Google Keep ou de arquivos Markdown
• Exporte tudo quando quiser, em arquivos Markdown (.md) padrão
• Código aberto: qualquer pessoa pode verificar como funciona

Privacidade:

• Não podemos ver suas notas
• Elas ficam no seu dispositivo, a menos que você ative a sincronização
• Sem anúncios

Suas notas. Seu armazenamento. Seu controle.

## Arabic (ar)

### Name

Open Keep: ملاحظات خاصة

### Short description

ملاحظات وقوائم مهام مفتوحة المصدر مع تشفير وقفل للتطبيق ومزامنة من اختيارك

### Full description

Open Keep تطبيق ملاحظات بسيط يحافظ على الخصوصية، لمن يريد التحكم الكامل في بياناته. بلا حساب وبلا جمع لبيانات شخصية: ملاحظاتك فقط، محفوظة بالطريقة وفي المكان اللذين تختارهما.

اكتب الملاحظات وقوائم المهام، واقفلها برمز PIN أو ببصمة إصبعك، وأبقها متزامنة على جميع أجهزتك باستخدام خدمة التخزين التي تستخدمها أصلًا.

الميزات:

• ملاحظات وقوائم مهام مع تصنيفات وألوان وصور وتثبيت
• تذكيرات لمرة واحدة أو متكررة
• أدوات للشاشة الرئيسية: أضف الملاحظات واقرأها وأشّر على ما أنجزته
• قفل التطبيق برمز PIN أو بصمة الإصبع أو الوجه
• تشفير AES بقوة 256 بت
• مزامنة اختيارية مع Google Drive أو Dropbox أو OneDrive أو خادم WebDAV الخاص بك (مثل Nextcloud) أو مجلد على جهازك
• استيراد ملاحظاتك من Google Keep أو من ملفات Markdown
• تصدير كل شيء في أي وقت بملفات Markdown ‏(.md) القياسية
• مفتوح المصدر: يمكن لأي شخص التحقق من طريقة عمله

الخصوصية:

• لا يمكننا رؤية ملاحظاتك
• تبقى على جهازك ما لم تفعّل المزامنة
• بلا إعلانات

ملاحظاتك. تخزينك. تحكمك.

## Hebrew (iw-IL)

### Name

Open Keep: הערות פרטיות

### Short description

הערות ורשימות משימות בקוד פתוח, עם הצפנה, נעילת אפליקציה וסנכרון לבחירתך

### Full description

Open Keep היא אפליקציית הערות פשוטה ופרטית למי שרוצה שליטה מלאה בנתונים שלו. בלי חשבון ובלי איסוף מידע אישי: רק ההערות שלך, שמורות איך ואיפה שנוח לך.

אפשר לכתוב הערות ורשימות משימות, לנעול אותן עם קוד PIN או טביעת אצבע, ולסנכרן אותן בין כל המכשירים דרך שירות האחסון שכבר נמצא בשימוש.

תכונות:

• הערות ורשימות משימות עם תוויות, צבעים, תמונות והצמדה
• תזכורות, חד-פעמיות או חוזרות
• ווידג׳טים למסך הבית: הוספה, קריאה וסימון של הערות
• נעילת האפליקציה עם קוד PIN, טביעת אצבע או זיהוי פנים
• הצפנת AES של 256 סיביות
• סנכרון אופציונלי עם Google Drive, ‏Dropbox, ‏OneDrive, שרת WebDAV פרטי (כמו Nextcloud) או תיקייה במכשיר
• ייבוא הערות מ-Google Keep או מקובצי Markdown
• ייצוא של הכול בכל עת, בקובצי Markdown ‏(.md) סטנדרטיים
• קוד פתוח: כל אחד יכול לבדוק איך זה עובד

פרטיות:

• אין לנו אפשרות לראות את ההערות שלך
• הן נשארות במכשיר, אלא אם הסנכרון מופעל
• ללא פרסומות

ההערות שלך. האחסון שלך. השליטה שלך.
