# N-Food — Publicación en GitHub Pages

Este proyecto ya incluye la versión compilada y lista para funcionar en la carpeta **`docs/`** (sin necesidad de compilar nada ni instalar Node.js), además del flujo automático de **GitHub Actions**.

## Opción 1: La más rápida (subir el `.zip` y listo)

1. Descomprimí el `.zip` y subí todo su contenido a tu repositorio en GitHub (asegurate de que la carpeta **`docs/`** esté subida con `index.html`, `404.html`, `.nojekyll` y `assets/`).
2. En tu repositorio entrá a **Settings → Pages**.
3. En **Build and deployment → Source** elegí **Deploy from a branch**.
4. En **Branch** elegí **`main`** (o `master`) y en carpeta elegí **`/docs`**.
5. Tocá **Save** y esperá 1 minuto.

> No elijas `/ (root)`: la raíz contiene el código fuente (`src/main.tsx`) y por eso se ve en blanco.

## Opción 2: Automática con GitHub Actions

Si subís el repo usando Git o sincronización directa con GitHub (con `.github/workflows/deploy.yml`):

1. Entrá a **Settings → Pages → Build and deployment → Source** y elegí **GitHub Actions**.
2. En la pestaña **Actions**, ejecutá **Deploy to GitHub Pages**.

## Paso obligatorio en Firebase

Para que funcione el inicio de sesión con Google en tu dominio de GitHub Pages:

1. Abrí **Firebase Console → proyecto `nissa-57f85` → Authentication → Settings → Authorized domains**.
2. Agregá tu dominio **sin `https://` y sin barras** (por ejemplo: `tuusuario.github.io` o tu dominio personalizado).

## Reglas de Firebase

Si todavía no las publicaste, copiá las reglas **en inglés** (desactivando el traductor automático del navegador):

- `firestore.rules` → **Firestore Database → Reglas**
- `storage.rules` → **Storage → Reglas**

## Rutas principales

- Portada: `https://tuusuario.github.io/tu-repo/`
- Panel de local: botón **Mi tienda**
- Tienda pública: `https://tuusuario.github.io/tu-repo/#/nombre-del-local`
- Seguimiento de pedido: `https://tuusuario.github.io/tu-repo/#/order/ID`
- Panel administrador: `https://tuusuario.github.io/tu-repo/#/admin`

## Si editás el código en el futuro

Para volver a actualizar `docs/` desde tu computadora:

```bash
npm install
npm run build:pages
```
