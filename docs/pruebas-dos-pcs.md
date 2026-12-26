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
7. Un tercer PC intenta conectar a C durante una sesión: ve "Ese equipo ya está en otra sesión".

## 2. Aviso y permisos
8. El aviso muestra el nombre de T y la advertencia contra estafas.
9. C desmarca "ratón y teclado" al aceptar: T ve la pantalla pero no puede mover nada.
10. Durante la sesión, C quita el control: T ve "Solo puedes mirar" y deja de controlar al instante.
11. T mueve el ratón y, enseguida, C intenta devolver un permiso: sale "pide al técnico que deje de mover el ratón". Tras 3 s sin moverlo, sí funciona.
12. T intenta pulsar con su ratón el interruptor del panel de C para darse permisos: no debe lograrlo.

## 3. Imagen
13. El texto pequeño de C se lee bien en T (abrir un documento o una página web).
14. Mover una ventana en C: el movimiento se ve fluido en T (unas 30 img/s).
15. C con escalado de Windows al 125 % o 150 %: los clics de T caen exactamente donde apunta.
16. C con dos monitores: al aceptar, Windows pregunta qué pantalla compartir. Elegir la segunda: los clics caen en la segunda.
17. Con dos monitores, "Compartir otra pantalla" en el panel de C cambia la imagen y el control sigue cayendo bien.
18. C con dos monitores **del mismo tamaño**, compartiendo el secundario: anota si los clics caen bien (límite conocido: puede asumirse el principal).

## 4. Teclado
19. T escribe en el Bloc de notas de C: `ñ Ñ á é í ó ú ü ¿ ¡ @ € #` y una frase normal.
20. Teclados distintos (T en español, C en inglés o al revés): los caracteres salen iguales.
21. Atajos: Ctrl+C / Ctrl+V dentro de C, Alt+Tab y cada opción del menú *Atajos*.
22. T mantiene pulsada una tecla (p. ej. Shift) y C termina la sesión: en C no queda la tecla pegada.

## 5. Archivos
23. T envía una foto y un archivo de ~100 MB: llegan a `Descargas\Supportly` de C y se abren bien.
24. C quita "Puede enviarte archivos": el botón de T se desactiva y un envío se rechaza.
25. Un archivo con nombre raro (`informe:final?.txt`) llega con los caracteres prohibidos cambiados por `_`.

## 6. Administrador
26. C pulsa "Abrir como administrador" y acepta en Windows: la app se reabre con "Modo administrador activo".
27. Con modo administrador, T puede usar el Administrador de tareas y regedit en C.
28. Sin modo administrador, T intenta usar el Administrador de tareas: anota qué pasa (se espera que no responda a los clics).
29. Aparece una ventana de permisos de Windows (UAC) en C: T la ve en negro o congelada y no puede pulsarla; C pulsa Sí. (Límite de Windows.)

## 7. Fin de sesión
30. C pulsa "Terminar sesión": T vuelve al inicio con aviso. La contraseña de C es nueva.
31. T pulsa "Desconectar": C vuelve al inicio.
32. Se desconecta el internet de C a mitad de sesión: los dos salen de la sesión en menos de 1 minuto.
33. C cierra la ventana de Supportly durante una sesión: T sale de la sesión.

## 8. Instalación
34. El instalador funciona en un Windows 10 y en un Windows 11 sin nada instalado.
35. La versión portable abre sin instalar.
36. Anota el aviso de SmartScreen que aparece (esperado: "editor desconocido").
