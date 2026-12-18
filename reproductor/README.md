# Reproductor

Reproductor de video y audio para Windows hecho con Electron. Tiene dos ventanas: una solo con el video y una barra de controles flotante.

**Atajos:** Espacio = pausa, ← → = 10 s, ↑ ↓ = volumen, F = pantalla completa, M = silenciar.

## Subir el proyecto a GitHub

1. Crea un repositorio nuevo en github.com (puede ser privado).
2. Entra al repositorio y pulsa **Add file > Upload files**.
3. Arrastra todo el contenido de la carpeta, **incluida la carpeta `.github`** (ahí está el workflow que compila el .exe).
4. Pulsa **Commit changes**.

## Descargar el .exe

1. Abre la pestaña **Actions** del repositorio.
2. Entra al último "Compilar .exe portable" (también puedes lanzarlo a mano con **Run workflow**).
3. Cuando termine, baja a **Artifacts** y descarga **Reproductor-portable**. Dentro del .zip está el .exe.

## Compilar localmente

Requiere Node.js instalado.

```
npm install
npm run dist
```

El .exe queda en la carpeta `dist`.

## Notas

- Los formatos dependen del códec: `.avi` y algunos `.mkv` pueden no reproducirse. Si un archivo falla, la barra lo avisa y pasa al siguiente.
- La posición y el tamaño de las ventanas y el volumen se guardan entre sesiones.
