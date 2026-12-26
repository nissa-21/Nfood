# N-Food — Publicación en GitHub Pages (`nissa-21/N-FOOD`)

Este proyecto está preparado para funcionar en **GitHub Pages** tanto en subruta (`https://nissa-21.github.io/N-FOOD/`) como en dominio propio.

## Importante al subir el `.zip`

Asegurate de subir **todas las carpetas**, no solo los archivos sueltos de la raíz:
- **`docs/`** (ya trae la web compilada lista para funcionar)
- **`src/`**
- **`public/`**
- **`.github/workflows/deploy.yml`**

> Si subís archivos arrastrando en la web de GitHub, es muy común que se omitan las carpetas o `.github`. Lo más confiable es usar **el botón GitHub de AI Studio**, **GitHub Desktop** o `git push`.

## Opción 1: Usar la versión ya compilada en `/docs` (más rápida)

1. En tu repositorio entrá a **Settings → Pages → Build and deployment**.
2. En **Source** elegí **Deploy from a branch**.
3. En **Branch** elegí **`main`** y en carpeta elegí **`/docs`**.
4. Tocá **Save** y esperá 1 minuto.

> Nunca elijas `/ (root)`: el `index.html` de la raíz es el código fuente (`/src/main.tsx`) y por eso la página se ve en blanco.

## Opción 2: Compilación automática con GitHub Actions

1. En **Settings → Pages → Build and deployment → Source** elegí **GitHub Actions**.
2. En la pestaña **Actions** ejecutá **Deploy to GitHub Pages**.

## Paso obligatorio en Firebase Authentication

1. Abrí **Firebase Console → `nissa-57f85` → Authentication → Settings → Authorized domains**.
2. Agregá **`nissa-21.github.io`** (sin `https://` y sin `/N-FOOD`).

## Rutas en GitHub Pages

- Portada: `https://nissa-21.github.io/N-FOOD/`
- Tienda pública: `https://nissa-21.github.io/N-FOOD/#/nombre-del-local`
- Seguimiento de pedido: `https://nissa-21.github.io/N-FOOD/#/order/ID`
- Super Admin: `https://nissa-21.github.io/N-FOOD/#/admin`

## Si editás el código más adelante

```bash
npm install
npm run build:pages
```
