# Wiki.js knowledge service (Architecture Hub)

Wiki.js is an optional companion service, deployed from this repository but using its own PostgreSQL database. This avoids implementing a separate knowledge editor. It **does not** automatically import Confluence or configure SSO.

## Windows or Linux with Docker Engine

1. Copy the sample environment: `cp .env.wiki.example .env` (PowerShell: `Copy-Item .env.wiki.example .env`); set a strong `WIKI_DB_PASSWORD` in `.env`.
2. Run `docker compose -f compose.wikijs.yml up -d`.
3. Open `http://127.0.0.1:3000` and complete Wiki.js initial administrator setup.
4. The data is persisted in the `wiki_pgdata` Docker volume. Include it in **separate regular backups**.
5. For lifecycle: `docker compose -f compose.wikijs.yml pull && docker compose -f compose.wikijs.yml up -d`. Test version updates before production.

Running this does not change Architecture Hub's SQLite database. Existing Architecture Hub can stay on ports 8001/5174.

## CI/CD and production caveats

A GitHub Actions workflow validates the Wiki.js compose specification for each change. **That is CI, not automatic deployment**. Running containers requires a Docker-capable host or runner; provisioning the host, HTTPS reverse proxy, backup storage and DNS are infrastructure tasks. Do not expose port 3000 publicly; compose binds to 127.0.0.1 only. Configure reverse proxy with TLS and proper authentication before remote use.

Use a secret store for production credentials, never repository files. Before Confluence shutdown make an independent, verified export of pages, attachments and metadata. Confluence migration, user provisioning, SSO and article-level links from Architecture Hub are separate integration steps.

## Привязка документации в Architecture Hub (AH-06-03)

- ИС: паспорт → «База знаний»; компонент: карточка → «База знаний».
- Поток и сетевой сегмент (зона/VLAN/VRF): выбрать строку реестра → «Документация Wiki.js» в панели выбранного объекта.
- При наличии прав и настроенного поиска найти статью и нажать «Связать». Одна статья может относиться к разным объектам, но одна пара `entity_type + entity_id + wiki_page_id` не дублируется. Удаление связи не удаляет статью.
- Сохранённые локальные ссылки доступны и при недоступном поиске. Переход формируется по постоянному ID статьи: `WIKI_PUBLIC_URL/i/<wiki_page_id>`, а сохранённые название и путь остаются снимком метаданных на момент привязки. При переносе или переименовании страницы Wiki.js 2.x сам перенаправляет по ID с проверкой прав читающего пользователя ([документация](https://docs.requarks.io/guide/pages), [описание поддержки redirect](https://docs.requarks.io/releases/previous)). При удалении статьи или отказе в доступе результат определяется самим Wiki.js; Hub не подменяет его контент и не передаёт серверный токен. Переход на статью требует корректного `WIKI_PUBLIC_URL` и входа пользователя непосредственно в Wiki.js; наличие привязки не доказывает существование/доступность удалённой статьи.
- Привязки принадлежат конкретному каноническому ID. Панель при смене объекта не принимает поздний ответ предыдущего запроса. Backend проверяет права реестра сущности в дополнение к правам базы знаний, при удалении по контексту сверяет пару владельца. Старый клиент может удалить связь через ID, новый передаёт `entity_type` и `entity_id` и получает 409 при конфликте. Повторный конкурентный attach отвечает 409, не 500.
- В URL не допускаются абсолютная замена страницы, обход пути, управляющие символы, вложенная схема и параметры/фрагмент; некорректные прежние ссылки показывают только метаданные. Поиск использует серверный токен и не возвращает его в браузер. Интерфейс не открывает ссылки с другого origin относительно настроенного публичного URL.

Синтетическая проверка использует заглушку внешнего списка страниц, реальную временную SQLite для самих привязок и отдельный сценарий задержанного/неверного ответа. **Это не реальная проверка доступности Wiki.js на сервере**: настройка подключения, доступы удалённого Wiki, импорт Confluence и SSO требуют отдельной приёмки.
