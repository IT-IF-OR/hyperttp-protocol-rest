# @hyperttp/protocol-rest

[English](https://github.com/IT-IF-OR/hyperttp-protocol-rest/blob/main/README.md) | [Русский](https://github.com/IT-IF-OR/hyperttp-protocol-rest/blob/main/lang/ru/README.md)

REST-отправитель, получатель и публичные типы REST для Hyperttp. Пакет заменяет
`@hyperttp/sender-rest` и реализацию REST, ранее встроенную в ядро.
Старый отправитель использовал протокол `http`; канонический идентификатор — `rest`.

```ts
import { HyperCore } from "@hyperttp/core";
import { RestProtocol } from "@hyperttp/protocol-rest";

const core = new HyperCore({ protocols: [RestProtocol] });
const response = await core.rest.get("https://example.com/users");
await core.destroy();
```

`HyperClient` из `hyperttp` регистрирует REST автоматически. При прямом использовании
`HyperCore` необходимо явно зарегистрировать `RestProtocol`. Импорт одних только
типов не регистрирует протокол во время выполнения.

Экспортируются `RestProtocol`, `RestSender`, `RestReceiver`, `HttpMethod`,
`RestInput`, `RestRequestOptions`, `RestClientMethods`, `RestServerInput`,
`RestServerResponse`, `RestServerHandler`, `RestHeaders`, `HyperClientError`
и `TimeoutError`.

Типы запросов, ответов и клиентских методов REST расширяют `@hyperttp/types`
через module augmentation. Пакет не зависит от ядра во время выполнения.

## Сервер

```ts
await core.listen({
  protocol: "rest",
  port: 3000,
  handler: (request) => ({ status: 200, body: { path: request.path } }),
});
```

Получатель декодирует запросы и сериализует ответы; прослушивание и управление
транспортом остаются задачей ядра. Протокол не предоставляет прикладную валидацию
и авторизацию. Ограничения размера тела, перенаправления и credentials находятся
в ведении транспорта.

## Миграция

- Замените импорты REST из `@hyperttp/core` и `@hyperttp/core/rest` импортами из
  `@hyperttp/protocol-rest`.
- Замените `@hyperttp/sender-rest` этим пакетом; смените протокол `http` на `rest`
  и используйте канонический контракт запроса `RestInput`.
- При прямом создании `HyperCore` добавьте `protocols: [RestProtocol]`.
- Ошибки REST теперь принадлежат этому пакету: импортируйте `TimeoutError` отсюда
  или проверяйте стабильные коды ошибок вместо идентичности класса из ядра.

Ядро сохраняет резервные HTTP-транспорты, но не отправитель/получатель REST.
Для прямых потребителей ядра это несовместимое изменение. Локальная версия
автоматически не повышалась; перед публикацией ядра выберите подходящий major-релиз.

## Тестирование и CI

Установите зависимости через Bun (в CI используется Bun 1.4.5), затем настоящий Chromium:

```sh
bun install --ignore-scripts
bunx --no-install playwright install --with-deps chromium
bun run test:all
```

`test:all` запускает полный общий набор тестов в Node.js, Bun, Deno и headless
Chromium через Vitest 5.1.2 и `@vitest/browser-playwright` 5.1.2. Тесты выполняются
в настоящих средах и браузере, без эмуляции DOM и полифиллов Node API.
Для общей команды нужны все три консольные среды выполнения.

| Команда | Проверка |
| --- | --- |
| `bun run test` / `bun run test:node` | Node.js: общие тесты и Node-совместимость |
| `bun run test:bun` | Bun: общие тесты и Node-совместимость |
| `bun run test:deno` | Deno: общие тесты и Node-совместимость (`-A` нужен тестовому раннеру) |
| `bun run test:browser` | Настоящий Chromium: все общие наборы `tests/**/*.test.ts` |
| `bun run typecheck` | Исходники, тесты и обе конфигурации Vitest |
| `bun run lint` / `bun run format:check` | Качество исходников и тестов |
| `bun run build` | Сборка распространяемого пакета |

Из Chromium исключены только `tests/**/*.node.test.ts`: интеграция отмены Node
`Readable` и сравнения UTF-8/BOM с Buffer. Они продолжают выполняться в Node.js,
Bun и Deno. Общие тесты без пропусков проверяют Web streams, async iterables,
отмену, очистку таймаутов, преобразование тел, некорректный UTF-8, байтовые
представления и регрессии query-параметров. Общие фикстуры декодирования также
проверяют нативное поведение браузера: сейчас получатель сохраняет UTF-8 BOM при
наличии Buffer, но удаляет его браузерным TextDecoder. Поэтому JSON с BOM остаётся
текстом с Buffer, но разбирается в браузере. Это существующее различие покрыто
тестами, а не скрыто полифиллом. Браузерные тесты проверяют логику протокола,
но не Node-потоки или прослушивающий HTTP-сервер.

CI проверяет качество, сборку и содержимое пакета, запускает полные наборы в
Node.js 22/24/26, Bun 1.4.5, Deno 2.9.x и Chromium. Только после успеха **всех**
задач при push в `main` отдельная задача с правом записи создаёт аннотированный
тег `v<версия package.json>`, если он отсутствует. Существующие теги не перемещаются;
ошибка проверки удалённых тегов завершает задачу с ошибкой. Pull request, ручной
запуск и вызов переиспользуемого workflow не создают теги. Тегирование не публикует
пакет и не меняет его версию.
