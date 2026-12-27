# N-Food — GitHub Pages (`https://nissa-21.github.io/N-FOOD/`)

## Publicar subiendo solo los archivos del `.zip` (SIN carpetas, SIN renombrar nada)

1. Descargá el `.zip` y descomprimilo.
2. Subí los archivos sueltos de la raíz a **`github.com/nissa-21/N-FOOD`** (asegurate de incluir **`index.html`** y **`github-pages-index.html`**). **No hace falta subir ninguna carpeta ni renombrar nada.**
3. En **Settings → Pages → Build and deployment**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main`
   - **Folder:** `/ (root)`
   - Tocá **Save**.
4. Esperá 1 minuto y abrí **`https://nissa-21.github.io/N-FOOD/`**.

## Configuración obligatoria en Firebase (`nissa-57f85`)

1. **Dominio autorizado (login con Google):**
   - **Authentication → Settings → Authorized domains** → agregá **`nissa-21.github.io`** (sin `https://` y sin `/N-FOOD`).
2. **Reglas de Firestore (necesarias para guardar fotos de productos incluso sin Firebase Storage):**
   - **Firestore Database → Reglas** → pegá el contenido de **`firestore.rules`** en **inglés** (desactivá el traductor automático del navegador) y tocá **Publicar**.
3. **Firebase Storage (opcional):**
   - Si tenés Storage activado, pegá **`storage.rules`** en **Storage → Reglas**.
   - Si **no** tenés Storage activado (plan gratuito Spark), la app optimiza y guarda las fotos automáticamente directo en Firestore.

## Si editás el código más adelante

```bash
npm install
npm run build:pages
```
