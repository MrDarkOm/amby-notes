# Командная строка Amby (`amby`) и MCP

> Язык: [English](cli.md) · **Русский**
>
> Это дружелюбное руководство. Точные правила (все флаги, поля JSON и коды ошибок) описаны в
> [контракте CLI](../cli.md), [контракте инструментов MCP](../mcp.md) и
> [контракте локального IPC](../cli-ipc.md). Эти документы написаны на английском.

`amby` — программа командной строки, которая входит в состав приложения Amby. Она работает с тем же
хранилищем Markdown-заметок, что и приложение, но из терминала: можно искать заметки, создавать и
править их, менять свойства, работать с базами данных и автоматизировать всё это скриптами. Та же
программа умеет работать как [MCP-сервер](#7-amby-в-ии-ассистенте-mcp): ИИ-ассистент сможет читать
ваши заметки и, если вы разрешите, править их.

Приложение нужно, когда вы пишете и просматриваете заметки. `amby` нужен, когда надо что-то
автоматизировать, изменить много заметок сразу, поработать по SSH или дать ассистенту ограниченный
доступ к хранилищу.

**Содержание**

1. [Установка и проверка](#1-установка-и-проверка)
2. [Выбор хранилища и безопасность](#2-выбор-хранилища-и-безопасность)
3. [Обзор за пять минут](#3-обзор-за-пять-минут)
4. [Повседневные задачи](#4-повседневные-задачи)
5. [Скрипты](#5-скрипты)
6. [Язык CLI](#6-язык-cli)
7. [Amby в ИИ-ассистенте (MCP)](#7-amby-в-ии-ассистенте-mcp)
8. [Если что-то пошло не так](#8-если-что-то-пошло-не-так)
9. [Шпаргалка по командам](#9-шпаргалка-по-командам)

Примеры ниже запускались на небольшом одноразовом хранилище с заметками «Project Alpha», «Meeting
notes» и «Reading list». Длинный вывод сокращён до `…`. У вас имена и идентификаторы будут другими.
Сообщения CLI в примерах показаны на английском (`AMBY_LANG=en`); на русской системе они появятся
по-русски, см. [Язык CLI](#6-язык-cli). Коды в квадратных скобках (`[notFound]`) от языка не зависят.

---

## 1. Установка и проверка

Установщик приложения уже включает `amby`. Остаётся сделать так, чтобы терминал его находил.

### Простой способ (все системы)

Откройте **Настройки → Общие → Командная строка** и нажмите **Подключить** рядом с пунктом «Команда amby в
терминале». Затем откройте **новое** окно терминала.

- **macOS и Linux:** Amby создаёт ссылку на свой CLI в `~/.local/bin/amby`. Если ваша оболочка ещё не
  ищет программы в этой папке, Amby добавляет одну помеченную строку в `~/.zprofile` (zsh),
  `~/.bash_profile` или `~/.profile` (bash). Для других оболочек создаётся только ссылка, а папку в
  PATH нужно добавить самостоятельно. Чужая программа `amby` в этой папке никогда не заменяется.
- **Windows:** Amby добавляет папку установленного приложения в `Path` вашей учётной записи.
- **Отключить** там же удаляет ссылку и ровно те строки, которые добавил Amby.

### Проверка

```sh
amby --version
```

```text
amby 0.1.10
```

```sh
amby --help
```

### Без кнопки в настройках

| Система | Как запустить                                                                                                                                                  |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS   | `/Applications/Amby.app/Contents/MacOS/amby --version`. Ссылку в PATH можно создать так: `ln -s /Applications/Amby.app/Contents/MacOS/amby ~/.local/bin/amby`. |
| Windows | Запустите `amby.exe` из папки, где лежит исполняемый файл Amby, или добавьте эту папку в `Path` своей учётной записи.                                          |
| Linux   | Пакеты с исполняемыми файлами содержат `amby`. Для AppImage: `./Amby.AppImage --amby-cli --help`; всё после `--amby-cli` передаётся в CLI.                     |

### Автодополнение в оболочке

Табуляция дополняет команды и флаги:

```sh
# zsh: добавьте в ~/.zshrc
eval "$(amby completions zsh)"

# bash: добавьте в ~/.bashrc
eval "$(amby completions bash)"

# fish
amby completions fish > ~/.config/fish/completions/amby.fish
```

```powershell
# PowerShell 5.1 и 7+: добавьте в $PROFILE
amby completions powershell | Out-String | Invoke-Expression
```

Для `completions` хранилище не нужно.

### Встроенная справка

`amby --help` показывает все команды. У каждой команды есть своя справка с параметрами и примерами:

```sh
amby search --help
amby db --help
amby help db set
```

---

## 2. Выбор хранилища и безопасность

### Какое хранилище использует `amby`

Побеждает первый подходящий вариант:

1. `--vault ПУТЬ` в командной строке.
2. Переменная окружения `AMBY_VAULT`.
3. Хранилище по умолчанию, заданное командой `amby vault use ПУТЬ`.
4. Хранилище, которое вы последним открывали в приложении.

```sh
amby --vault ~/Notes ls              # один раз
export AMBY_VAULT=~/Notes            # для этой сессии оболочки
amby vault use ~/Notes               # запомнить для всех следующих вызовов
```

```sh
amby vault list      # известные Amby хранилища, * отмечает выбранное
amby vault current   # только путь, удобно в скриптах
```

```text
* /Users/anna/Notes
```

`amby doctor` показывает, какое хранилище выбрано и почему, и запущено ли приложение:

```sh
amby doctor
```

```text
Vault	/Users/anna/Notes
Selection source	--vault
Desktop	unreachable
Desktop protocol	unknown
Vault lease	unknown
Index snapshot	disk fallback
Pending structural recovery	no
Databases	enabled
Templates	enabled
Daily notes	disabled
Supernotes	enabled
Creative	disabled
```

`doctor` только смотрит и ничего не меняет. «Unreachable» означает лишь, что приложение не запущено, и
это нормально.

> Если хранилище не найдено, вы увидите `Choose a vault with --vault, AMBY_VAULT or amby vault use.`
> (`vaultRequired`, код выхода 2).

### Как называть заметки в командах

Везде, где команде нужна `NOTE`, можно указать:

- путь от корня хранилища: `Projects/Alpha.md` (самый точный вариант) или `Projects/Alpha` (`.md` можно не писать);
- заголовок заметки: `"Project Alpha"` (`amby-id`, первый заголовок `# …` или имя файла);
- `amby-id` заметки.

Если у двух заметок одинаковый заголовок, будет ошибка `ambiguousNote` со списком кандидатов; выберите
нужную по пути. Имена с пробелами берите в кавычки.

> `amby cat Projects/Alpha`, `amby cat Projects/Alpha.md` и `amby cat "Project Alpha"` читают одну и ту
> же заметку. Точный путь побеждает всегда; следом пробуется путь без `.md`, затем заголовки и ID.

### Что только читает, а что пишет

| Только чтение                                                                                                                                                                                                                           | Изменяет хранилище                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ls`, `cat`, `view`, `outline`, `section`, `search`, `info`, `links`, `backlinks`, `tags`, `orphans`, `unresolved`, `attachments`, `templates`, `history list/show`, `doctor`, `db list/show/rows/cat/guide`, `archive list`, `vault …` | `new`, `append`, `write`, `edit`, `patch`, `daily`, `prop set/style/rename/order/delete`, `bulk`, `rename`, `move`, `archive`, `restore`, `delete`, `recover`, `attach`, `history restore`, `db new/set/append/link/delete/create/view add` |

### Что защищает ваши данные

- **Предпросмотр.** Почти у каждой команды, которая пишет, есть `--dry-run`: она покажет, что произойдёт,
  и ничего не изменит. `bulk` требует либо `--dry-run`, либо `--yes`.
- **История.** Перед изменением текста через `write`, `append`, `edit`, `patch` или `daily append`
  прежний текст сохраняется как версия (причина `cli-edit`), даже если автоматическая история
  выключена. Правки свойств сохраняют версию, когда в хранилище включена история. Версии смотрите
  через `amby history list`, а [вернуть](#версии-и-история) можно любую.
- **Корзина, а не стирание.** `delete` переносит в системную корзину и никогда не удаляет навсегда;
  если корзина недоступна, ничего не удаляется. Другой обратимый вариант — `archive` (Архив).
- **Ваше форматирование сохраняется.** Правки не трогают нетронутый frontmatter, метаданные других
  приложений, BOM и тип переводов строк заметки.
- **Конфликты отклоняются, а не затираются.** Если заметка изменилась между чтением и записью, `write`
  и правки баз данных остановятся с конфликтом (код 6), а не перезапишут её.
- **Атомарная запись.** Файлы пишутся так, что сбой не оставит заметку наполовину записанной.

### CLI при открытом приложении

Работать можно одновременно.

- Чтение работает всегда.
- Если вы измените заметку из CLI, пока она открыта в приложении, приложение увидит внешнее
  изменение. Если там были несохранённые правки, их защитит обычная обработка конфликтов Amby.
- Когда хранилище удерживает приложение, структурные операции (переименование, перенос, архив,
  восстановление, удаление, `recover`, часть правок баз данных и свойств) передаются работающему
  приложению по закрытому локальному соединению, поэтому они не мешают друг другу.
- Команды, которым нужен монопольный доступ, ждут до 10 секунд завершения другой команды, затем
  останавливаются с `vaultBusy` (код 7). `AMBY_LOCK_WAIT_MS=30000` ждёт дольше, `0` не ждёт.

> **Первый раз в хранилище:** для правки свойств хранилище должно один раз побывать открытым в
> приложении (оно подготавливает настройки свойств). До этого `amby prop set` ответит
> `Open this vault in Amby once to enable property edits.` Читать свойства можно сразу.

---

## 3. Обзор за пять минут

Выберите хранилище один раз и попробуйте несколько команд.

```sh
export AMBY_VAULT=~/Notes
```

**Осмотритесь**

```sh
amby ls
```

```text
Inbox/
Projects/
Reading/
Templates/
```

```sh
amby ls Projects
```

```text
Alpha.md
Meeting notes.md
```

**Прочитайте заметку**

```sh
amby cat "Meeting notes"
```

```text
---
status: paused
tags: [work]
---
# Meeting notes

Agenda for [[Project Alpha]].

## Decisions

- Ship the beta in March
…
```

`cat` печатает файл ровно так, как он лежит на диске. Для красивого просмотра есть
`amby view "Meeting notes"` (прокручивается в терминале; выход — `q`).

**Найдите**

```sh
amby search alpha
```

```text
Projects/Alpha.md	Project Alpha
Projects/Meeting notes.md	Meeting notes
```

**Посмотрите связи**

```sh
amby backlinks "Project Alpha"
```

```text
Projects/Meeting notes.md
```

**Допишите**

```sh
printf -- '- Follow up with Ann\n' | amby append "Meeting notes"
```

```text
Projects/Meeting notes.md
```

**Создайте заметку**

```sh
printf '# Standup\n\nNothing yet.\n' | amby new Inbox/Standup
```

```text
Inbox/Standup.md
```

**Посмотрите изменение до того, как внести его**

```sh
amby patch Standup --old "Nothing yet" --new "All quiet" --dry-run
```

**Посмотрите версии**

```sh
amby history list Standup
```

```text
01M91BDCR7N735KXZZ501KXW2M	1796415599367	cli-edit	68
```

(Столбцы: идентификатор версии, время, причина и размер. В терминале время показывается
как обычная локальная дата.)

---

## 4. Повседневные задачи

### Чтение и поиск заметок

**Список, чтение, просмотр**

```sh
amby ls Projects                 # содержимое папки (папки заканчиваются на /)
amby cat "Project Alpha"         # исходный Markdown байт в байт
amby view "Project Alpha"        # отформатированный просмотр с прокруткой
amby view "Project Alpha" --props --plain   # напечатать отформатированно, со свойствами сверху
```

В просмотрщике: стрелки или `j`/`k` — прокрутка, `Space`/`b` — страница, `g`/`G` — в начало/в конец, `/` —
поиск (затем `n`/`N` к следующему/предыдущему), `q` или Esc — выход. С `--mouse` работает колесо мыши
(но тогда терминал не выделяет текст, поэтому по умолчанию оно выключено).

**Только нужная часть**

```sh
amby outline "Project Alpha"
```

```text
7	# Project Alpha
11	## Plan
16	## Risks
```

(Число — номер строки в файле.)

```sh
amby section "Project Alpha" Plan
```

```text
## Plan

- Draft the spec
- Review with the team #work/review
```

Если заголовок встречается дважды, нужен `--occurrence 2`; иначе будет `headingNotUnique`.

**Передайте раздел в просмотрщик**

```sh
amby section "Project Alpha" Risks | amby view -
```

**Поиск**

`search` принимает необязательный текст и фильтры; должны совпасть все фильтры.

```sh
amby search "release"                                  # текст в названиях и содержимом
amby search --tag work                                 # находит и вложенные теги вроде work/review
amby search --tag work --property status=active        # свойство равно значению (или элементу списка)
amby search --property reviewed                        # свойство просто есть
amby search --folder Projects --limit 5
```

```text
Projects/Alpha.md	Project Alpha
```

Регистр в названиях и значениях не важен ни в одном алфавите. Вывод — путь, табуляция, заголовок. Лимит
по умолчанию — 50.

**Сведения об одной заметке**

```sh
amby info "Project Alpha"
```

```text
Projects/Alpha.md
id	01M91000000000000000000001
size	321
words	29
tags	alpha, work, work/review
links	2 out, 1 in, 1 unresolved
properties	5
attachments	0 (0 missing)
```

**Подводные камни**

- `amby search` без запроса и фильтров — ошибка: нужен хотя бы один из них.
- Значение, которое начинается с `--`, пишется слитно: `--tag=--work`.
- В перенаправленном выводе (в файл или через конвейер) — обычный текст с табуляциями, необычные
  символы экранируются. В терминале столбцы выровнены и читаются легко.

### Создание и правка заметок

Текст для `new`, `append` и `write` берётся из стандартного ввода или из `--file`.

**Новая заметка**

```sh
printf '# Meeting notes\n\nAgenda.\n' | amby new Projects/Kickoff
```

```text
Projects/Kickoff.md
```

Папка должна уже существовать. `new` добавляет `.md`, выдаёт заметке новый `amby-id` и не заменяет
существующий файл (`alreadyExists`).

**Дописать в конец**

```sh
printf 'Decisions\n' | amby append "Kickoff"
amby append "Kickoff" --file notes-from-call.md
```

**Заменить всё тело**

```sh
amby write "Standup" --file new-body.md --dry-run
```

```diff
--- Inbox/Standup.md
+++ Inbox/Standup.md
@@ -3,5 +3,4 @@
 ---
 # Standup

-Nothing yet.
-Follow up with Ann
+Rewritten.
```

```sh
amby write "Standup" --file new-body.md
```

`write` заменяет только тело. Давайте ему текст без заголовка frontmatter: уже существующий заголовок и
BOM остаются байт в байт.

**Заменить один фрагмент**

```sh
amby patch "Standup" --old "Rewritten" --new "Final"
amby patch "Standup" --old "TODO" --new "DONE" --all      # все вхождения
amby patch "Standup" --old "draft " --new=                # пустой --new= удаляет найденное
```

`patch` заменяет точный фрагмент тела (frontmatter он никогда не трогает). Если текста нет, будет
`textNotFound` (код 3); если он встречается несколько раз без `--all` — `textNotUnique` (код 4).

**Править один раздел по заголовку**

`section` умеет и править. Вы называете заголовок, а не копируете точный текст:

```sh
amby section "Release" "Acceptance criteria" --check 2 --dry-run
```

```diff
--- Projects/Release.md
+++ Projects/Release.md
@@ -6,7 +6,7 @@
 ## Acceptance criteria

 - [ ] Draft the spec
-- [ ] Review with the team
+- [x] Review with the team
 - [ ] Ship it

 ## Notes
```

```sh
amby section "Release" "Acceptance criteria" --check 2             # отметить 2-й пункт чек-листа
amby section "Release" "Acceptance criteria" --uncheck 2           # снять отметку
amby section "Release" Notes --append "- Called the supplier"      # добавить после последней строки раздела
amby section "Release" Notes --replace - --file notes.md           # заменить текст (из файла; без --file — из stdin)
```

```text
Projects/Release.md
```

- Пункты нумеруются с 1 внутри раздела (вложенные считаются, блоки кода — нет). Если пункта с таким
  номером нет, будет `itemNotFound` (код 3); нет заголовка — `headingNotFound`, а повторяющемуся
  заголовку нужен `--occurrence N`.
- Раздел идёт до следующего заголовка того же или более высокого уровня, подразделы входят в него.
- Записываются только изменённые байты: заголовок, BOM, остальные разделы и окончания строк остаются как
  были, а версия сохраняется в истории, как у `patch`. Указывайте что-то одно: `--append`, `--replace`
  или `--check`/`--uncheck`.

**Править в своём редакторе**

```sh
amby edit "Standup"
```

Тело откроется в `$VISUAL` (или `$EDITOR`). Если закрыть редактор без изменений или он завершится с
ошибкой, ничего не записывается.

**Подводные камни**

- `write` нужно тело, а не целый файл с заголовком `---`. Заголовок меняйте через `patch` или
  `prop set`.
- Windows PowerShell 5.1 заменяет не английский текст в конвейере на `?`. Используйте `--file` с файлом
  UTF-8 или PowerShell 7.
- Если заметку тем временем изменили, `write` вернёт `revisionConflict` (код 6): прочитайте её снова и
  повторите. `append` повторяет попытку сам.

### Модули

Команда `amby modules` открывает список модулей активного пресета хранилища.

```text
Модули хранилища — Notes
> [x] Базы данных             Табличные представления заметок и их свойств.
  [ ] Творческая мастерская   (требует Базы данных)
  [x] Шаблоны
  [x] Мультизаметки
  [ ] Ежедневные заметки
↑↓ выбор · Пробел переключить · Enter проверить · Esc отменить
```

Перемещайтесь стрелками ↑/↓ или клавишами j/k. Пробел переключает модуль,
Enter показывает изменения. Нажмите Enter ещё раз, чтобы сохранить, или
Esc либо q, чтобы отменить. Если хранилище открыто в Amby, изменения
появятся и в настройках, и на панелях.

```sh
amby --lang ru modules --json
amby --lang ru modules enable "Творческая мастерская" daily --dry-run --json
amby --lang ru modules enable "Творческая мастерская" daily
amby --lang ru modules disable "Базы данных" --with-dependents
```

Для Творческой мастерской также включатся Базы данных. Чтобы выключить
Базы данных, пока мастерская включена, укажите оба модуля или добавьте
`--with-dependents`. Подойдут названия и идентификаторы модулей,
например `"Ежедневные заметки"`, `daily` или `amby.daily`.

### Шаблоны и ежедневные заметки

Шаблоны — обычные заметки в папке шаблонов (`Templates/`, если вы не выбрали другую). Обе возможности
— модули рабочей области; если модуль выключен, будет `moduleDisabled` с подсказкой включить его в
**Настройки → Модули**. «Ежедневные заметки» по умолчанию выключены.

```sh
amby templates
```

```text
Meeting
```

```sh
amby new Projects/Kickoff --template Meeting
amby cat Kickoff
```

```text
---
amby-id: 01M91BD4M4091TQSEQF35KEVJS
status: draft
---
# Kickoff

Date: 2026-12-04 22:19

## Agenda
```

`{{title}}`, `{{date}}` (`ГГГГ-ММ-ДД`) и `{{time}}` (`ЧЧ:ММ`) подставляются, сам шаблон не меняется.

**Ежедневные заметки**

```sh
amby daily                         # открыть или создать заметку на сегодня, вывести путь
```

```text
Daily/2026-12-04.md
```

```sh
amby daily --date 2026-11-20       # другой день
printf -- '- Called the supplier\n' | amby daily append
amby daily --dry-run
```

`daily append` при необходимости сначала создаёт заметку. Флаги `--template` и `--folder` важнее
настроек модуля.

### Свойства

Свойства — это строки `ключ: значение` во frontmatter заметки. CLI меняет только ту строку, которую вы
назвали.

```sh
amby prop list "Project Alpha"
```

```text
status	select	paused
people	list	Ann, Bob, Carol
tags	list	work, alpha
due	date	2026-12-31
```

Столбцы: имя, тип, значение.

```sh
amby prop set "Project Alpha" status paused          # задать / создать
amby prop set "Project Alpha" priority 3 --type number
amby prop set "Project Alpha" due 2026-12-31 --type date
amby prop set "Project Alpha" people Ann Bob Carol    # несколько значений — это список
amby prop set "Project Alpha" due                     # без значения — очистить
amby prop rename "Project Alpha" priority urgency
amby prop order "Project Alpha" status people         # эти два — первыми
amby prop delete "Project Alpha" urgency
```

Типы: `text`, `number`, `checkbox`, `date`, `select`, `list`, `url`.

`prop style` меняет внешний вид свойства (тип, значок, варианты), не трогая заголовок заметки:

```sh
amby prop style "Project Alpha" status --type select \
  --settings '{"options":["active","paused","done"],"default":"active","colors":{"done":"green"}}'
```

**Подводные камни**

- Значение, которое начинается с `-`, пишется после `--`: `amby prop set Meeting delta -- -5`.
- `rename`, `order` и `style` требуют, чтобы у заметки был `amby-id` — он есть у заметок, открытых в
  приложении, и у созданных через `amby new`. Менять значения можно и без него.
- У строки [базы данных](#базы-данных) свойство принимает только допустимые значения (неизвестный
  вариант — это `unknownOption` со списком допустимых).

### Теги, ссылки и «сироты»

```sh
amby tags
```

```text
#alpha	1
#books	1
#work	2
#work/review	1
```

```sh
amby links "Project Alpha"        # на что ссылается заметка
amby backlinks "Project Alpha"    # кто ссылается на неё
amby unresolved                   # ссылки на несуществующие заметки
amby orphans --folder Inbox       # заметки, на которые никто не ссылается
```

```text
Projects/Alpha.md	[[Budget]]
```

У `orphans` и `unresolved` есть `--folder` и `--limit`. Теги — это свойство `tags` плюс теги `#вот-так`
в тексте.

Типичная уборка — найти заметки с битыми ссылками и пометить их (см. [Скрипты](#5-скрипты)).

### Вложения

```sh
amby attachments "Reading list"                # файлы, на которые ссылается заметка
amby attachments read assets/agenda.txt        # вывести одно вложение по его пути
amby attach "Reading list" ~/Downloads/report.pdf
amby attach "Reading list" ~/Pictures/chart.png --name "Q3 chart.png" --no-link
```

```text
assets/file_01M91BEHBPXEP69HT0ETMMA765.txt
```

```text
Agenda
- budget
```

`attachments read ПУТЬ` выводит текстовый файл как текст. Двоичный файл (PDF, картинка) записывается
точными байтами, если вывод перенаправлен (`amby attachments read assets/chart.png > chart.png`) или
указан `--raw`; в терминале вместо этого печатается одна строка (путь, тип, размер, вид), чтобы не
засорять экран. Картинка может быть до 10 МиБ, любой другой файл — до 128 КиБ. `--json` возвращает файл
в base64.

`attach` копирует файл в папку вложений хранилища под новым уникальным именем, добавляет в заметку ссылку
(картинки встраиваются) и оставляет исходный файл на месте. `--no-link` только копирует. Файлы больше
100 МБ отклоняются.

### Базы данных

База данных — это папка заметок («строк») с типизированными свойствами. Команды `amby db` требуют модуль
«Базы данных» (в стандартной рабочей области он включён).

**Создать базу** (пустую или готовую доску задач):

```sh
amby db create . Tasks --kind task-board --dry-run
amby db create . Tasks --kind task-board
```

```text
Tasks	Tasks	01M91BEQ9CPJJBN5QT4AWGB75B
```

(`.` — корень хранилища; столбцы: название, папка, ID. В режиме `--dry-run` вместо ID печатается `-`.)

**Осмотреть**

```sh
amby db list
amby db show Tasks
```

```text
Tasks	Tasks
Status	status	To Do, In Progress, Review, Done
Assignee	select	Agent, Owner
Labels	multiSelect
Depends on	relation
Blocks	relation
Session	text
```

Базу можно назвать по ID, по названию (регистр не важен) или по папке (`./Tasks`).

**Добавить и прочитать строки**

```sh
amby db new Tasks "Fix login bug" --set "Status=In Progress" --set "Assignee=Agent"
amby db new Tasks "Write the spec"
amby db rows Tasks
```

```text
4c956b	Fix login bug	Assignee=Agent	Status=In Progress
szzeed	Write the spec	Status=To Do
```

Первый столбец — короткий **идентификатор строки** (handle). Строку можно назвать по нему, по
заголовку, по пути или по ID.

Фильтр и сортировка:

```sh
amby db rows Tasks --where "Status!=Done" --sort "title:desc" --limit 100
amby db rows Tasks --where "Status=In Progress"
```

Должны выполняться все `--where`. Опечатка в названии варианта — это ошибка со списком допустимых, а не
пустой результат.

**Безопасно изменить ячейку**

```sh
amby db set Tasks "Write the spec" Status "In Progress" --if "To Do"
```

```text
szzeed	Write the spec	Status=In Progress
```

`--if "To Do"` значит «только если там всё ещё To Do». Запустите команду второй раз, и она будет
отклонена:

```text
The cell does not hold the value you expected, so nothing was written. Its current value is shown below; read the row again with amby db rows and decide whether to repeat the change. [valueChanged]
  Status is now: In Progress
```

Код выхода 6. Так двое (люди или агенты) не возьмут одну и ту же задачу. Даже без `--if` `db set` не
перезапишет ячейку, которую кто-то изменил после чтения.

Чтобы за один шаг взять задачу для агента, запишите его имя в той же записи и проверяйте позже:

```sh
amby db set Tasks "Write the spec" Status Review --if "In Progress" --also "Session=agent-7" --dry-run
amby db set Tasks "Write the spec" Status Review --if "In Progress" --also "Session=agent-7"
amby db set Tasks "Write the spec" Status Done --if Review --only-if "Session=agent-9"
```

```text
54c6j9	Write the spec	Session=agent-7	Status=Review
The cell does not hold the value you expected, so nothing was written. ... [valueChanged]
  Session is now: agent-7
```

`--also` записывает ещё ячейки той же строки одной записью (всё или ничего); `--only-if` отклоняет
изменение, если другие ячейки не содержат названных значений (его принимает и `db append`).
Инструменты MCP `set_database_value` (`also`, `onlyIf`, `dryRun`) и `append_note` (`database`, `onlyIf`)
делают то же самое.

Ещё правки ячеек:

```sh
amby db set Tasks "Write the spec" Labels bug docs     # несколько значений — только для мультивыбора (варианты должны существовать)
amby db set Tasks "Write the spec" Session             # без значения — очистить ячейку
amby db set Tasks "Write the spec" Details --file details.txt   # длинный или многострочный текст
```

**Добавить поле и вариант**

Поля (свойства) базы тоже можно добавлять из терминала:

```sh
amby db field add Tasks Estimate --type number
amby db field add Tasks Area --type select --option Web --option API --dry-run
```

```text
Estimate	number	01M91DXGBFHAXW2G4B8MPT2PJK
```

Чтобы переименовать подпись поля или саму базу и связать две базы:

```sh
amby db field rename Tasks Estimate "Story points"
amby db rename Tasks Backlog
amby db relation add Backlog Epics Epic Backlog --single
```

```text
Story points	01M91NBJPX850NH36KVGXBJVSM
Backlog	Tasks	01M91NBJPM8V0V0P8ZPZA6TWVF
Epic	01M91NBKE008VPRRG181AZ40GN	01M91NBKEH0EF91TE4XX1C4GD1
```

Переименование поля сохраняет значения; переименование базы сохраняет папку и ID (в примерах дальше
база по-прежнему называется Tasks). `db relation add БАЗА ЦЕЛЬ ИМЯ ОБРАТНОЕ_ИМЯ` создаёт поле связи в базе и
парное поле в целевой базе; `--single` разрешает связывать одну строку. Строки связываются командой
`db link`.

Типы: `text`, `number`, `checkbox`, `date`, `url`, `select`, `multi-select`, `status`. Если такое имя в
базе уже есть, будет `propertyExists` (код 6). Значение, которого нет среди вариантов, по-прежнему
отклоняется, поэтому опечатка никогда не станет вариантом. Когда новый вариант действительно нужен,
добавьте его явной командой:

```sh
amby db new Tasks "Style the page" --set "Area=Web"
```

```text
This property has no options yet. Add one with: amby db option add DATABASE PROPERTY NAME [unknownOption]
```

```sh
amby db option add Tasks Area Web --dry-run
amby db option add Tasks Area Web --color "#22c55e"
amby db option add Tasks Status Blocked --group inProgress     # у варианта Status есть группа
```

```text
Area	Web	#22c55e
```

Без `--color` берётся наименее используемый цвет палитры. Добавление уже существующего варианта —
`optionExists`, а прежнее имя другого варианта, которое ещё хранят строки, — `optionNameInUse`; сохранённые значения строк и остальные варианты не затрагиваются.

**Назвать строку коротким ключом (`TASK-124`)**

Amby не нумерует строки, но база может хранить собственные ключи. Добавьте текстовое поле `Key` (или
`Ключ`) и заполните его: его значение называет строку в любой команде наравне с заголовком, handle и
путём:

```sh
amby db field add Tasks Key --type text
amby db new Tasks "Fix login bug" --set "Key=TASK-1"
amby db set Tasks TASK-1 Status Done
amby db link Tasks TASK-3 "Depends on" TASK-2
```

```text
fk0egs	Fix login bug	Status=Done
```

Ключ сравнивается сначала точно, затем без учёта регистра. Две строки с одним ключом дают `ambiguousNote` и
список путей, поэтому держите ключи уникальными.

**Связи**

```sh
amby db link Tasks "Release notes" "Depends on" "Write the spec"
amby db rows Tasks
```

```text
4c956b	Fix login bug	Assignee=Agent	Status=In Progress
j2vap9	Release notes	Depends on=Write the spec	Status=To Do
szzeed	Write the spec	Blocks=Release notes	Status=In Progress
```

Обратная сторона (`Blocks`) заполняется сама. `db link` без цели снимает связи. Если связанную задачу
потом перенесли в архив, связь всё равно показывает её заголовок.

**Текст заметки-строки**

```sh
amby db cat Tasks "Write the spec"
printf -- '- drafted outline\n' | amby db append Tasks "Write the spec"
amby db view Tasks "Write the spec"
```

**Представления и уборка**

```sh
amby db view add Tasks "By person" --layout board --group Assignee
amby db delete Tasks "Release notes" --dry-run
```

```text
Would move to the system trash: Tasks/Release notes.md
  Tasks/Release notes.md
```

Режимы отображения: `table`, `board`, `list`, `gallery`, `chart`.

**Инструкция для ассистента**

```sh
amby db guide Tasks
```

печатает короткое руководство в Markdown (какие команды использовать, как безопасно взять задачу), его
можно вставить в `AGENTS.md` проекта.

**Подводные камни**

- Новая строка с уже существующим заголовком отклоняется с `rowExists` и показывает существующую
  строку; `--duplicate` создаст ещё одну, если она действительно нужна.
- Варианты (в том числе у мультивыбора, как «Labels») должны уже существовать: `db set` и
  `db new --set` их не выдумывают. Добавьте вариант командой `amby db option add`.
- Заголовок строки становится именем файла, поэтому `/ \ : * ? " < > |` отклоняются с `invalidTitle`,
  который называет найденные символы. Пишите тире: `"Fix - login bug"`.
- Свойство Status никогда не бывает пустым; очистка отклоняется с `statusRequired`.
- Заголовок, который начинается с `-`, пишется после `--`: `amby db new Tasks -- "-dash"`.

### Творческая мастерская

Включите модули «Творчество» и «Базы данных» в настройках Amby и выберите хранилище.
В примере `jq` передаёт идентификаторы и ревизии из одной команды в другую.

```sh
amby workshop new . World --operation-id world
WORKSHOP=$(amby workshop list --json | jq -er '.data.workshops[0].workshopId')
REVISION=$(amby workshop show "$WORKSHOP" --json | jq -er '.data.workshop.revision')
REVISION=$(amby workshop update "$WORKSHOP" --name Worldbuilding --tags '["draft"]' \
  --expected-revision "$REVISION" --operation-id details --json | jq -er '.data.revision')
amby workshop section add "$WORKSHOP" Research \
  --expected-revision "$REVISION" --operation-id research
STORY=$(amby workshop story new "$WORKSHOP" Beginning --operation-id beginning --json |
  jq -er '.data.storyId')
amby workshop show "$WORKSHOP"
amby workshop story show "$STORY"
LEVEL=$(amby workshop story show "$STORY" --json | jq -er '.data.text.levels[0].id')
amby workshop page new "$STORY" Opening --level-id "$LEVEL" --order-key a0
```

`workshop show` выводит разделы и истории. `workshop story show` показывает уровни текста по
порядку и ID форматов. Для вложенной страницы выберите более глубокий уровень в `--level-id`
и передайте `noteId` родительской страницы в `--parent-note-id`. Чтобы очистить теги, укажите
`--tags '[]'`. Для каждого нового запроса берите новый ID операции, а при повторе той же
журналируемой операции используйте исходный ID.
Все параметры перечислены в [справочнике команд мастерской](../cli.md#creative-workshop).

### Массовые правки

`bulk` меняет все заметки, которые нашёл фильтр. Фильтры те же, что у `search` (`--tag`, `--property`,
`--folder`, плюс `--query ТЕКСТ`); нужен хотя бы один. Нужно указать `--dry-run` (показать заметки) или
`--yes` (выполнить); затрагивается не больше 200 заметок.

```sh
amby bulk set reviewed yes --tag work --dry-run
```

```text
Projects/Alpha.md
Inbox/Planning.md
```

```sh
amby bulk set reviewed yes --tag work --yes
amby bulk move Archive --folder Inbox --property status=done --yes
```

Каждая заметка обрабатывается отдельно. Если часть заметок не удалось изменить, остальные всё равно
изменятся, в выводе будет каждая ошибка, а код выхода — 8. Заметка из этой папки, которую не удалось прочитать
(занята или повреждена), попадёт в список с кодом `unreadableNote`: она могла подходить под фильтр. `bulk move` обновляет ссылки, а целевая папка
должна существовать. Без `--yes` и `--dry-run`:

```text
Give the bulk edit either --dry-run or --yes. Run 'amby bulk set --help'. [usage]
```

### Переименование, перенос, архив, удаление, восстановление

Команды принимают пути от корня хранилища и обновляют ссылки, которые на них указывали.

```sh
amby rename "Projects/Meeting notes.md" "Planning" --dry-run
```

```text
Projects/Meeting notes.md → Projects/Planning.md
  Projects/Alpha.md
```

Строки с отступом — другие заметки, ссылки в которых будут переписаны.

```sh
amby rename "Projects/Meeting notes.md" "Planning"
amby move "Projects/Planning.md" Inbox        # существующая папка или . для корня хранилища
amby archive "Inbox/Planning.md"              # перенести в архив хранилища (напечатает, куда)
amby archive list
amby restore "Inbox/Planning.md"              # путь внутри архива; при занятом имени выберет свободное
amby delete "Inbox/Planning.md" --dry-run
amby delete "Inbox/Planning.md"               # в системную корзину
```

```text
Inbox/Planning.md → .amby/archive/Inbox/Planning.md
```

`restore` печатает обратный путь (`.amby/archive/Inbox/Planning.md → Inbox/Planning.md`).

Ссылка `[[Meeting notes]]` после переименования станет `[[Planning]]`. Если имя станет неоднозначным,
запишется полный путь, чтобы ссылка продолжала вести на ту же заметку.

`delete` отправляет в системную корзину, откуда восстанавливайте через Finder, Проводник или файловый
менеджер. Полного удаления в CLI нет.

Если структурная операция прервалась (отключили питание, закрыли терминал), выполните:

```sh
amby recover
```

```text
Journal check completed.
```

Она также возобновляется сама перед следующей структурной записью или когда приложение откроет
хранилище. Если за время прерывания файлы изменились, восстановление ничего не трогает и отвечает
`recoveryRequired`; проверьте хранилище, прежде чем повторять.

### Версии и история

```sh
amby history list "Standup"
```

```text
01M91BE2C88423TQCCH6VZ1B36	1796415621512	restore	62
01M91BDCVZHQ51FBRF0KAEMJXQ	1796415599487	cli-edit	66
01M91BDCTKG79C482FPYHJ2T29	1796415599443	cli-edit	87
```

Сначала новые: ID, время, причина, размер в байтах. Посмотрите старую версию, проверьте восстановление
и затем выполните его:

```sh
amby history show "Standup" 01M91BDCR7N735KXZZ501KXW2M
amby history restore "Standup" 01M91BDCR7N735KXZZ501KXW2M --dry-run
```

```text
Would restore 01M91BDCR7N735KXZZ501KXW2M to Inbox/Standup.md
```

```sh
amby history restore "Standup" 01M91BDCR7N735KXZZ501KXW2M
```

```text
Restored 01M91BDCR7N735KXZZ501KXW2M to Inbox/Standup.md
```

Перед восстановлением текущий текст сохраняется отдельной версией (причина `restore`), так что
восстановление можно отменить. `history list` и `show` только читают.

### Несколько команд сразу

Отдельной «пакетной» команды нет. Команды можно запускать друг за другом, в скрипте или параллельно:
`amby` безопасно упорядочивает записи.

- Командам, которым нужно хранилище, приходится ждать предыдущую (по умолчанию 10 секунд), затем они
  отвечают `vaultBusy` (код 7). Время ожидания меняет `AMBY_LOCK_WAIT_MS`.
- `append` повторяет себя после параллельного изменения; `write` останавливается с `revisionConflict`,
  а не заменяет текст, которого не видел; `db new` создаёт одну строку, даже если одновременно запущено
  шесть одинаковых команд.
- Одна команда — одна ошибка: чтобы остановиться на первой проблеме, соединяйте через `&&`.

```sh
amby new Projects/Retro --template Meeting \
  && amby prop set Retro status active \
  && amby daily append --file retro-links.md
```

Для многих заметок сразу лучше [`bulk`](#массовые-правки): он проверяет каждую заметку и сообщает обо
всех.

---

## 5. Скрипты

### Вывод в JSON

Каждая команда принимает `--json` (до команды или после) и печатает один объект JSON. При успехе есть
`data`, при ошибке — `error.code`.

```sh
amby --json search --tag work
```

```json
{
  "data": {
    "results": [
      {
        "id": "…",
        "matchType": "content",
        "path": "Projects/Alpha.md",
        "title": "Project Alpha",
        "snippet": "…"
      }
    ]
  },
  "ok": true,
  "schemaVersion": 1
}
```

Ошибка:

```sh
amby --json cat Nope
```

```json
{ "error": { "candidates": [], "code": "notFound" }, "ok": false, "schemaVersion": 1 }
```

Полезные пути: `search` → `.data.results[]`; `tags` → `.data.tags[]`; `unresolved` → `.data.links[]`
(`source`, `label`); `info` → `.data`; `db rows` → `.data.rows[]` (`handle`, `title`, `display`,
`values`); `history list` → `.data.versions[]`; `vault current` → `.data.vault`.

### Коды выхода

| Код | Значение                                                                            |
| --- | ----------------------------------------------------------------------------------- |
| 0   | Успех                                                                               |
| 1   | Сбой чтения, настроек, обращения к приложению или вывода                            |
| 2   | Неверный вызов, не выбрано хранилище или значение не подходит                       |
| 3   | Хранилище, заметка, строка, база, шаблон, свойство, заголовок или текст не найден   |
| 4   | Найдено больше одного совпадения (заметка, строка, заголовок, текст …)              |
| 5   | Путь за пределами видимого хранилища                                                |
| 6   | Занятое имя, существующий заголовок строки, изменённое значение или конфликт правок |
| 7   | Хранилище занято или автоматическое восстановление не завершилось                   |
| 8   | Массовая правка выполнена, но часть заметок не удалась                              |

### Рецепты с jq

```sh
# пути и заголовки заметок с тегом "work"
amby --json search --tag work | jq -r '.data.results[] | [.path, .title] | @tsv'

# каждая битая ссылка и заметка, в которой она находится
amby --json unresolved | jq -r '.data.links[] | "\(.source): \(.label)"'

# сколько раз встречается каждый тег, самые частые первыми
amby --json tags | jq -r '.data.tags[] | "\(.count)\t#\(.tag)"' | sort -rn

# незавершённые задачи
amby --json db rows Tasks --where "Status!=Done" | jq -r '.data.rows[] | "\(.handle)  \(.title)"'

# устойчивый код ошибки
amby --json cat Nope | jq -r '.error.code'
```

```text
Inbox/Planning.md	Meeting notes
Projects/Alpha.md	Project Alpha
```

### Пример скрипта для оболочки

Пометить каждую заметку со ссылкой на несуществующую, и вывести, что изменилось:

```sh
#!/bin/sh
set -eu
export AMBY_VAULT="$HOME/Notes"

amby --json unresolved | jq -r '.data.links[].source' | sort -u |
while IFS= read -r note; do
  amby prop set "$note" review needed > /dev/null
  echo "marked: $note"
done
```

Обработка сбоев по коду выхода:

```sh
amby --json cat "Weekly plan" > /tmp/plan.json
case $? in
  0) echo "found" ;;
  3) echo "no such note" ;;
  4) echo "several notes match; use the path" ;;
  *) echo "something else went wrong" ;;
esac
```

Если одновременно пишет много агентов или скриптов: сначала `--dry-run`, `bulk` для многих заметок и
проверки `--if` для ячеек баз данных.

### PowerShell

```powershell
$env:AMBY_VAULT = "$HOME\Notes"

# поиск и чтение в виде объектов
$hits = amby --json search --tag work | ConvertFrom-Json
$hits.data.results | ForEach-Object { "$($_.path)  $($_.title)" }

# обработка ошибки
$r = amby --json cat "Weekly plan" | ConvertFrom-Json
if (-not $r.ok) { Write-Warning "amby: $($r.error.code)" }

# создать заметку из файла UTF-8 (безопасно для не английского текста в Windows PowerShell 5.1)
amby new Inbox/Idea --file idea.md
```

Аргументы берите в двойные кавычки: они одинаково работают в sh, PowerShell и cmd.

---

## 6. Язык CLI

Справка, ошибки и подсказки просмотрщика говорят по-английски или по-русски. CLI берёт первый
доступный источник:

1. `--lang en|ru`, например `amby --lang ru --help`
2. `AMBY_LANG` со значением `en` или `ru`
3. `LC_ALL`, затем `LC_MESSAGES`
4. язык, выбранный в приложении
5. `LANG`
6. в Windows — язык интерфейса системы
7. английский

```sh
AMBY_LANG=ru amby --help
amby --lang en doctor
```

Машинный вывод (`--json`, коды ошибок в `[скобках]`) от языка не зависит.

---

## 7. Amby в ИИ-ассистенте (MCP)

### Что такое MCP

Model Context Protocol (MCP) — стандартный способ, которым ИИ-ассистент (Claude, Cursor, Codex и другие)
вызывает инструменты локальной программы. `amby mcp` превращает ваше хранилище в такой набор инструментов:
ассистент может искать и читать заметки и, только если вы разрешите, создавать и править их.
Ассистент общается с `amby` через канал на вашем компьютере; сам Amby ничего никуда не отправляет.

```sh
amby --vault ~/Notes mcp
```

Обычно вы не запускаете это сами: процесс стартует приложение ассистента. (Если запустить его в
терминале, он просто ждёт сообщений протокола; выход — Ctrl+C.)

### Подключение одним нажатием

В **Настройки → Общие → Командная строка → ИИ-агенты** есть плитки Claude Code, Codex, Cursor и Antigravity.
**Подключить** настраивает хранилище, открытое сейчас. У каждого клиента свой переключатель
**Редактирование** («Только чтение» или «Чтение и запись» для всего хранилища). Amby использует
собственную команду `mcp add` каждой программы (а для Cursor — его окно установки, где Cursor просит
подтверждение) и сам никогда не правит их конфигурацию. Сервер Cursor удаляется в настройках Cursor.

### Подключение вручную

**Только чтение (по умолчанию):**

```sh
amby --vault /Users/anna/Notes mcp
```

**С записью во всём хранилище:**

```sh
amby --vault /Users/anna/Notes mcp --allow-write
```

**С записью в одной папке** (`Projects` и всё внутри неё; папка должна существовать):

```sh
amby --vault /Users/anna/Notes mcp --allow-write=Projects/
```

Указывайте абсолютный путь к хранилищу. Если `amby` не в PATH приложения, которое его запускает, дайте
полный путь (в macOS `/Applications/Amby.app/Contents/MacOS/amby`; для AppImage команда — путь к
AppImage, а `--amby-cli` ставится первым среди аргументов).

#### Claude Desktop

Отредактируйте файл конфигурации (**Settings → Developer → Edit Config**), обычно это
`~/Library/Application Support/Claude/claude_desktop_config.json` в macOS или
`%APPDATA%\Claude\claude_desktop_config.json` в Windows, затем перезапустите Claude Desktop:

```json
{
  "mcpServers": {
    "amby": {
      "command": "/Applications/Amby.app/Contents/MacOS/amby",
      "args": ["--vault", "/Users/anna/Notes", "mcp"]
    }
  }
}
```

Чтобы разрешить правки в одной папке, сделайте аргументы
`["--vault", "/Users/anna/Notes", "mcp", "--allow-write=Projects/"]`.

#### Claude Code

```sh
claude mcp add --scope user amby -- amby --vault ~/Notes mcp
# с правками в одной папке
claude mcp add --scope user amby-projects -- amby --vault ~/Notes mcp --allow-write=Projects/
claude mcp list
```

`--` отделяет параметры Claude от запускаемой команды.

#### Cursor и другие клиенты со stdio

Большинство клиентов принимают тот же вид JSON, что и Claude Desktop (`mcpServers` → имя → `command` и
`args`). В Cursor положите его в `~/.cursor/mcp.json` (для всех проектов) или `.cursor/mcp.json` (для
одного проекта):

```json
{
  "mcpServers": {
    "amby": {
      "command": "amby",
      "args": ["--vault", "/Users/anna/Notes", "mcp"]
    }
  }
}
```

В Codex то же делается из командной строки: `codex mcp add amby -- amby --vault ~/Notes mcp`.

В Windows укажите полный путь к `amby.exe` и экранируйте обратную косую черту в JSON:
`"command": "C:\\path\\to\\amby.exe"` (папка, куда установлен Amby).

### Что может ассистент

Сервер только для чтения предлагает 22 инструмента; с разрешением на запись добавляется ещё около 30.
(Инструменты баз данных появляются, только пока включён модуль «Базы данных»; инструментам мастерской
нужен ещё модуль «Творческая мастерская».)

| Назначение                | Инструменты                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Поиск и чтение            | `search_notes`, `list_folder`, `read_note`, `get_outline`, `read_section`, `get_note_info`, `list_tags`                                                                                                                                                                                                                                                         |
| Ссылки и порядок          | `get_links`, `find_orphans`, `list_unresolved_links`                                                                                                                                                                                                                                                                                                            |
| Свойства                  | `get_properties` (чтение); `set_property`, `set_property_appearance`, `rename_property`, `delete_property`, `reorder_properties` (запись)                                                                                                                                                                                                                       |
| Вложения                  | `list_attachments`, `read_attachment` (чтение); `add_attachment` (запись)                                                                                                                                                                                                                                                                                       |
| Шаблоны и ежедневные      | `list_templates` (чтение); `new_note_from_template`, `daily_note` (запись)                                                                                                                                                                                                                                                                                      |
| Создание и правка заметок | `new_note`, `append_note`, `write_note`, `edit_note` (замена точного фрагмента), `edit_section` (добавить, заменить или отметить пункты в одном разделе по заголовку)                                                                                                                                                                                           |
| Организация               | `rename_item`, `move_item`, `archive_item`, `restore_item`, `delete_item` (в корзину), `bulk_set_property`, `bulk_move`; `list_archive` (чтение); `recover_operations` (запись)                                                                                                                                                                                 |
| История                   | `list_versions`, `read_version` (чтение); `restore_version` (запись)                                                                                                                                                                                                                                                                                            |
| Базы данных               | `list_databases`, `read_database`, `read_database_guide`, `query_database` (чтение); `create_database`, `create_database_view`, `create_database_row`, `set_database_value`, `add_database_property`, `add_database_option`, `create_database_relation`, `set_database_relation`, `rename_database`, `rename_database_property`, `delete_database_row` (запись) |
| Творческая мастерская     | `list_workshops`, `read_workshop`, `read_story` (чтение); `create_workshop`, `create_story`, `create_text_page`, `create_workshop_section`, `update_workshop` (запись)                                                                                                                                                                                          |
| Открыть в приложении      | `open_in_amby` (показывает заметку в приложении; ничего не меняет)                                                                                                                                                                                                                                                                                              |

Кроме инструментов, сервер показывает каждую заметку как ресурс (`amby://vault/<путь>`) и предлагает
четыре готовых запроса: `summarize_tag`, `tidy_folder`, `fix_broken_links` и `review_orphans`.
Подробности об аргументах и кодах ошибок — в [контракте инструментов MCP](../mcp.md).

### Что можно попросить

Только с чтением:

- «Найди в моём хранилище заметки о запуске Q3 и кратко перечисли принятые решения».
- «Какие заметки в `Projects/` имеют `status: active` и не имеют срока?»
- «Покажи заметки, на которые никто не ссылается, и предложи, куда каждую отнести».
- «Перечисли битые ссылки и скажи, какую заметку в каждом случае, вероятно, имели в виду».
- «Что изменилось в заметке "Weekly plan" за этот месяц? Сравни две последние версии».
- «Какие задачи в базе Tasks сейчас In Progress и чьи они?»

С записью в `Projects/`:

- «Наведи порядок в `Projects/`: сначала покажи план переименований, применяй только после моего
  согласия».
- «Добавь в Project Alpha раздел "Risks" с тем, что мы обсуждали».
- «Поставь `status: archived` всем заметкам с тегом 2025, сначала покажи предпросмотр».
- «Создай в Tasks задачу "Prepare the demo" со статусом To Do и свяжи её с "Write the spec"».

### О безопасности

- **По умолчанию — только чтение.** Инструменты записи не предлагаются, пока вы не укажете
  `--allow-write`. Если всё же попытаться записать, ответ будет `accessDenied`.
- **Давайте минимум прав.** `--allow-write=Projects/` ограничивает любую запись, включая ссылки,
  которые при переименовании пришлось бы переписать в других местах (такие запросы отклоняются как
  `outsideWriteScope`).
- **Всё обратимо.** Правки сохраняются как версии в истории (`ai-edit` для содержимого). Удаление идёт
  в корзину. Навсегда ничего не удаляется.
- **Предпросмотр.** Большинство инструментов записи принимают `dryRun`; хорошие ассистенты используют его
  первым, а встроенные запросы просят подтверждение перед записью.
- **Условные записи.** Правка, зависящая от прочитанного ассистентом, отклоняется, если заметка
  тем временем изменилась (`revisionConflict`).
- **Только локально.** Сервер работает через стандартный ввод и вывод запущенного вами процесса и не
  открывает сетевой порт. Скрытые и служебные папки и символические ссылки никогда не раскрываются.
- **Внедрение инструкций через текст реально.** Ассистент читает текст внутри заметок. Если в хранилище
  есть тексты из сторонних источников, держите права записи узкими.

---

## 8. Если что-то пошло не так

**`amby: command not found` («не распознано») после установки.**
Нажмите **Настройки → Общие → Командная строка → Подключить** и откройте новый терминал. В macOS/Linux
проверьте, что `~/.local/bin` есть в PATH. В Windows выполните в новом терминале `where amby`. Или
используйте полный путь из [раздела 1](#без-кнопки-в-настройках).

**`Choose a vault with --vault, AMBY_VAULT or amby vault use.` (`vaultRequired`).**
Хранилище не найдено. Передайте `--vault`, задайте `AMBY_VAULT` или один раз выполните
`amby vault use ПУТЬ`. Если открыть хранилище в приложении, оно станет запасным вариантом.

**`Not found. Check the name or the path. [notFound]` для существующей заметки.**
Путь считается от корня хранилища (`Projects/Alpha.md` или `Projects/Alpha`). Заголовок должен совпадать с
заголовком заметки. Найдите её через `amby search …`.

**`ambiguousNote`.**
У нескольких заметок одинаковый заголовок. Возьмите один из перечисленных путей.

**`This path is outside the visible vault. [accessDenied]`.**
Путь выходит за хранилище или указывает на скрытую или служебную папку. Используйте пути от корня
хранилища.

**`This module is turned off in the workspace. … [moduleDisabled]`.**
Включите модуль в **Настройки → Модули** («Ежедневные заметки», «Шаблоны», «Базы данных»).
«Ежедневные заметки» по умолчанию выключены.

**`Open this vault in Amby once to enable property edits. [propertiesNotMigrated]`.**
Один раз откройте хранилище в приложении. Чтение при этом работает.

**`This note has no amby-id. … [noteWithoutId]`.**
Для оформления, переименования и порядка свойств нужен ID. Откройте заметку в приложении (или создайте
её через `amby new`).

**Хранилище занято (`vaultBusy`, код 7).**
Другая команда (или приложение) пишет. Подождите и повторите или увеличьте `AMBY_LOCK_WAIT_MS`.

**Запись отклонена с `revisionConflict` или `valueChanged` (код 6).**
Заметка или ячейка изменились после того, как вы их прочитали. Прочитайте снова и решите, что делать;
CLI никогда не навязывает устаревшую запись.

**Приложение открыто на другом хранилище, структурная команда отклонена.**
Если Amby удерживает хранилище, которое сейчас не активно, переключитесь на него или закройте
приложение.

**`desktopRequestInterrupted`.**
Связь с приложением оборвалась после отправки запроса. Изменение могло произойти, а могло и нет.
Проверьте хранилище, прежде чем повторять команду.

**`trashUnavailable` при удалении.**
Системная корзина не приняла элемент, ничего не удалено. Используйте `amby archive`.

**`No editor could be launched. Set VISUAL or EDITOR. [editorUnavailable]`.**
Для `amby edit` нужен редактор, который дожидается закрытия файла, например
`export EDITOR="code --wait"`.

**Искажённый не английский текст в Windows.**
Windows PowerShell 5.1 передаёт `?` вместо не ASCII-символов. Используйте `--file` с файлом UTF-8 или
PowerShell 7.

**macOS сообщает, что приложение от неустановленного разработчика.**
Щёлкните Amby правой кнопкой → **Открыть** или разрешите его в **Системные настройки →
Конфиденциальность и безопасность**. Это нужно сделать один раз; встроенный `amby` после этого работает.

**Мешают цвета в выводе.**
Задайте `NO_COLOR=1`. Перенаправленный вывод всегда без цвета.

**Хочу понять, что именно делает CLI.**
`amby doctor` показывает хранилище, почему оно выбрано, состояние модулей и незавершённое
восстановление.

**MCP-клиент сообщает, что сервер не запустился.**
Выполните ту же команду в терминале (`amby --vault … mcp`). Указывайте абсолютные пути и к `amby`, и к
хранилищу, и убедитесь, что папка хранилища существует.

---

## 9. Шпаргалка по командам

Общие параметры: `--vault ПУТЬ`, `--json`, `--lang en|ru`, `-h/--help`, `-V/--version`.

| Команда                                       | Что делает                                                          | Пример                                                  |
| --------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------- |
| `vault list` / `use ПУТЬ` / `current`         | Показать, запомнить или напечатать хранилище                        | `amby vault use ~/Notes`                                |
| `doctor`                                      | Хранилище, источник выбора, приложение, модули, восстановление      | `amby doctor`                                           |
| `ls [ПАПКА]`                                  | Список папки                                                        | `amby ls Projects`                                      |
| `cat NOTE`                                    | Заметка ровно как хранится                                          | `amby cat "Project Alpha"`                              |
| `view NOTE\|-`                                | Просмотр с форматированием (`--props`, `--plain`, `--mouse`)        | `amby view "Project Alpha" --props`                     |
| `outline NOTE`                                | Заголовки с номерами строк                                          | `amby outline "Project Alpha"`                          |
| `section NOTE ЗАГОЛОВОК`                      | Текст раздела или его правка (`--append`, `--replace`, `--check N`) | `amby section "Project Alpha" Plan`                     |
| `search [ТЕКСТ]`                              | Поиск (`--tag`, `--property`, `--folder`, `--limit`)                | `amby search --tag work --property status=active`       |
| `info NOTE`                                   | Размер, слова, теги, число ссылок                                   | `amby info "Project Alpha"`                             |
| `links NOTE` / `backlinks NOTE`               | Исходящие / входящие ссылки                                         | `amby backlinks "Project Alpha"`                        |
| `tags`                                        | Все теги со счётчиками                                              | `amby tags`                                             |
| `orphans` / `unresolved`                      | Заметки без ссылок на них / битые ссылки                            | `amby unresolved`                                       |
| `new ПУТЬ`                                    | Создать заметку из stdin, `--file` или `--template`                 | `amby new Inbox/Idea --template Meeting`                |
| `append NOTE`                                 | Дописать в конец                                                    | `printf 'More\n' \| amby append Standup`                |
| `write NOTE`                                  | Заменить тело (`--dry-run` покажет diff)                            | `amby write Standup --file body.md --dry-run`           |
| `patch NOTE --old A --new B`                  | Заменить точный фрагмент (`--all`)                                  | `amby patch Standup --old Draft --new Final`            |
| `edit NOTE`                                   | Править тело в `$EDITOR`                                            | `amby edit Standup`                                     |
| `templates`                                   | Список шаблонов                                                     | `amby templates`                                        |
| `daily` / `daily append`                      | Открыть, создать или дополнить заметку дня                          | `amby daily --date 2026-11-20`                          |
| `prop list/set/style/rename/order/delete`     | Работа со свойствами                                                | `amby prop set Alpha status paused`                     |
| `attachments NOTE` / `attach NOTE ФАЙЛ`       | Список или добавление вложений                                      | `amby attach Alpha report.pdf`                          |
| `attachments read ПУТЬ`                       | Вывести одно вложение (`--raw` — байты)                             | `amby attachments read assets/agenda.txt`               |
| `bulk set` / `bulk move`                      | Изменить много заметок (`--dry-run` или `--yes`)                    | `amby bulk set status done --tag 2025 --yes`            |
| `rename` / `move`                             | Переименовать или перенести с обновлением ссылок                    | `amby rename "A/Old.md" New`                            |
| `archive` / `archive list` / `restore`        | В архив и обратно                                                   | `amby archive "Inbox/Old.md"`                           |
| `delete ПУТЬ`                                 | В системную корзину                                                 | `amby delete "Inbox/Old.md" --dry-run`                  |
| `recover`                                     | Завершить прерванную структурную операцию                           | `amby recover`                                          |
| `history list/show/restore`                   | Смотреть и восстанавливать версии                                   | `amby history restore Standup ID --dry-run`             |
| `db list/show/guide`                          | Осмотр баз данных                                                   | `amby db show Tasks`                                    |
| `db rows DB`                                  | Запрос строк (`--where`, `--sort`, `--limit`)                       | `amby db rows Tasks --where "Status=To Do"`             |
| `db new` / `db set` / `db link` / `db delete` | Создать строки, изменить ячейки, связать, удалить                   | `amby db set Tasks Spec Status Done --if "In Progress"` |
| `db cat` / `db view` / `db append`            | Прочитать или дополнить заметку строки                              | `amby db cat Tasks Spec`                                |
| `db create` / `db view add`                   | Новая база / новое представление                                    | `amby db create . Tasks --kind task-board`              |
| `db field add` / `db option add`              | Новое поле / новый вариант поля выбора                              | `amby db option add Tasks Status Blocked`               |
| `db rename` / `db field rename`               | Переименовать базу / поле                                           | `amby db rename Tasks Backlog`                          |
| `db relation add`                             | Связать две базы (`--single`)                                       | `amby db relation add Tasks Epics Epic Tasks`           |
| `open NOTE`                                   | Попросить приложение открыть заметку                                | `amby open "Project Alpha"`                             |
| `completions ОБОЛОЧКА`                        | Скрипт автодополнения                                               | `eval "$(amby completions zsh)"`                        |
| `mcp [--allow-write[=ПАПКА]]`                 | Запустить MCP-сервер                                                | `amby --vault ~/Notes mcp --allow-write=Projects/`      |

Переменные окружения: `AMBY_VAULT`, `AMBY_LANG`, `AMBY_LOCK_WAIT_MS`, `NO_COLOR`, `VISUAL`/`EDITOR`.
(`AMBY_APP_DATA_DIR` и `AMBY_DESKTOP_BIN` нужны для тестов и сборок разработчика.)
