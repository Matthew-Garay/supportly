# Pruebas con dos PCs reales

PC **C** = quien recibe ayuda (cliente). PC **T** = quien ayuda (técnico). Usar la misma versión en los dos.
Anota en cada punto: ✅, ❌ (con lo que pasó) o "no aplica".

## 1. Conexión
1. Misma red Wi-Fi: T conecta a C. Debe salir el aviso en C en menos de 10 s.
2. Redes distintas (C en casa, T con datos del celular compartidos): ¿conecta?
3. Los dos con datos móviles: probablemente **no** conecte (no hay TURN). Anota el mensaje que sale.
4. Contraseña equivocada: T ve "La contraseña no es correcta". Con la correcta después, conecta.
5. 5 contraseñas equivocadas seguidas: la 6.ª, aunque sea correcta, dice "Demasiados intentos". A los 5 min vuelve a funcionar.
6. C no responde al aviso: a los 30 s se rechaza solo y T lo ve.
7. Tras una sesión, el equipo de C aparece en *Recientes* de T. Pulsarlo rellena el código y pide la contraseña nueva.
8. Un tercer PC intenta conectar a C durante una sesión: ve "Ese equipo ya está en otra sesión".

## 2. Aviso y permisos
9. El aviso muestra el nombre de T y la advertencia contra estafas.
10. C desmarca "ratón y teclado" al aceptar: T ve la pantalla pero no puede mover nada.
11. Durante la sesión, C quita el control: T ve "Solo puedes mirar" y deja de controlar al instante.
12. T mueve el ratón y, enseguida, C intenta devolver un permiso: sale "pide al técnico que deje de mover el ratón". Tras 3 s sin moverlo, sí funciona.
13. T intenta pulsar con su ratón el interruptor del panel de C para darse permisos: no debe lograrlo.

## 3. Imagen
14. El texto pequeño de C se lee bien en T (abrir un documento o una página web).
15. Mover una ventana en C: el movimiento se ve fluido en T (unas 30 img/s).
16. C con escalado de Windows al 125 % o 150 %: los clics de T caen exactamente donde apunta.
17. C con dos monitores: al aceptar, Windows pregunta qué pantalla compartir. Elegir la segunda: los clics caen en la segunda.
18. Con dos monitores, "Compartir otra pantalla" en el panel de C cambia la imagen y el control sigue cayendo bien.
19. C con dos monitores **del mismo tamaño**, compartiendo el secundario: anota si los clics caen bien (límite conocido: puede asumirse el principal).

## 4. Teclado
20. T escribe en el Bloc de notas de C: `ñ Ñ á é í ó ú ü ¿ ¡ @ € #` y una frase normal.
21. Teclados distintos (T en español, C en inglés o al revés): los caracteres salen iguales.
22. Atajos: Ctrl+C / Ctrl+V dentro de C, Alt+Tab y cada opción del menú *Atajos*.
23. T mantiene pulsada una tecla (p. ej. Shift) y C termina la sesión: en C no queda la tecla pegada.

## 5. Archivos
24. T envía una foto y un archivo de ~100 MB: llegan a `Descargas\Supportly` de C y se abren bien.
25. C quita "Puede enviarte archivos": el botón de T se desactiva y un envío se rechaza.
26. Un archivo con nombre raro (`informe:final?.txt`) llega con los caracteres prohibidos cambiados por `_`.

## 6. Administrador
27. C pulsa "Abrir como administrador" y acepta en Windows: la app se reabre con "Modo administrador activo".
28. Con modo administrador, T puede usar el Administrador de tareas y regedit en C.
29. Sin modo administrador, T intenta usar el Administrador de tareas: anota qué pasa (se espera que no responda a los clics).
30. Aparece una ventana de permisos de Windows (UAC) en C: T la ve en negro o congelada y no puede pulsarla; C pulsa Sí. (Límite de Windows.)

## 7. Fin de sesión
31. C pulsa "Terminar sesión": T vuelve al inicio con aviso. La contraseña de C es nueva.
32. T pulsa "Desconectar": C vuelve al inicio.
33. Se desconecta el internet de C a mitad de sesión: los dos salen de la sesión en menos de 1 minuto.
34. C cierra la ventana de Supportly durante una sesión: T sale de la sesión.

## 8. Instalación
35. El instalador funciona en un Windows 10 y en un Windows 11 sin nada instalado.
36. La versión portable abre sin instalar.
37. Anota el aviso de SmartScreen que aparece (esperado: "editor desconocido").

## 9. Desde el celular (Android ayuda a un PC)
38. Instalar `Supportly-Android.apk`; abre sin cerrarse y dice "Listo para conectar".
39. Conectar a un PC con código y contraseña: el PC ve el aviso y, al permitir, el celular ve la pantalla.
40. Toque = clic donde se toca; mantener = clic derecho; mantener y arrastrar mueve una ventana.
41. Dos dedos arriba/abajo desplazan una página; pellizcar acerca la imagen y los toques siguen cayendo bien.
42. Botón Teclado: escribir `ñ á ü @` en el Bloc de notas del PC; borrar y Enter funcionan.
43. Girar el teléfono durante la sesión: la imagen se reajusta y los toques siguen exactos.
44. Intentar conectarse desde un PC al código del celular: sale "Ese equipo no puede recibir ayuda todavía".

