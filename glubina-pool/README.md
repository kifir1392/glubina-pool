This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). On Windows PowerShell, use `npm.cmd run dev` if script execution is disabled.

The development server binds to loopback. Both forms simulate a successful submission after client-side validation, and Yandex Metrica is disabled.

`npm run build` generates the production export in `out/`. Run `npm run preview` to serve that export at `http://127.0.0.1:4173`. Preview uses simulated forms and blocks external resource requests and native form submissions with Content Security Policy. The deployed site uses live Metrica and the real form endpoint.

For release verification, local publication and rollback, see the [deployment guide](deploy/README.md). Production publication is subject to the [infrastructure acceptance criteria](../ROADMAP.md#допуск-к-первой-безопасной-публикации).

## Добавление объекта или отзыва

1. Создай отдельную папку в `content/portfolio/` или `content/reviews/`.
2. В `text.txt` укажи заголовок или имя автора первой строкой. На следующей строке можно указать `Место: Город`. Описание или отзыв запиши отдельными абзацами.
3. Положи изображения рядом с `text.txt` или в подпапку `photos/`. Для портфолио изображения из `photos/` идут первыми. Имена внутри каждого каталога сортируются по алфавиту, поэтому для управляемого порядка используй префиксы `01-`, `02-`. Отзыв показывает первую фотографию либо инициал автора, если фото отсутствует.
4. Запусти `npm run build` и `npm run preview`. Генератор обновляет `app/content.generated.ts` и `public/content/` при сборке, а экспорт содержит готовые фотографии.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

Golos Text uses local WOFF2 subsets from Google Fonts (v7) with SIL OFL 1.1 in `public/fonts/golos-text/OFL.txt`. Builds work without Google Fonts access.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
