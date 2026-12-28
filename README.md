# N-Food — GitHub Pages y dominio propio (`n-food.ar`)

## Publicar subiendo solo archivos sueltos (SIN carpetas, SIN `.html` en la URL)

1. Descargá el `.zip` y descomprimilo.
2. Ignorá las carpetas y subí **estos 3 archivos sueltos** a tu repositorio (reemplazando los viejos):
   - **`index.html`**
   - **`github-pages-index.html`**
   - **`404.html`**
   (y **`storage.rules`** / **`firestore.rules`** si los guardás ahí).
3. En **Settings → Pages → Build and deployment**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main`
   - **Folder:** `/ (root)`
   - Tocá **Save**.

## URLs limpias (sin `.html` y sin `#`)

- En GitHub Pages:
  - Portada: `https://nissa-21.github.io/Nfood/`
  - Super Admin: `https://nissa-21.github.io/Nfood/admin`
  - Tienda pública: `https://nissa-21.github.io/Nfood/nombre-del-local`
- Cuando conectes tu dominio propio **`n-food.ar`**:
  - Portada: `https://n-food.ar/`
  - Super Admin: `https://n-food.ar/admin`
  - Tienda pública: `https://n-food.ar/nombre-del-local`

## Configuración en Firebase (`nissa-57f85`)

1. **Authentication → Settings → Authorized domains:** agregá **`nissa-21.github.io`** (y cuando lo actives, **`n-food.ar`**).
2. **Firestore Database → Reglas:** publicá **`firestore.rules`** en **inglés** (desactivando el traductor de Chrome).
3. **Storage → Reglas:** opcional si activás Firebase Storage (`storage.rules`). Si no, las fotos se guardan optimizadas en Firestore.
