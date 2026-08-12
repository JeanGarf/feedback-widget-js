@echo off

::
:: Lance la demo de feedback-widget-js dans un navigateur, servie sur une
:: vraie origine http plutot qu'en file://.
::
:: Le widget (demo/index.html) pointe vers l'instance Cloud Run de
:: feedback-service avec la cle publique de l'application
:: feedback-widget-js-demo (voir README.md, section "Demo manuelle").
:: file:// fonctionne aussi tant que le service accepte toute origine
:: (cf. application.yml, feedback.cors.allowed-origins, cote
:: feedback-service), mais cesserait de marcher si cette liste etait un jour
:: restreinte par application ; servir une vraie origine http evite d'en
:: dependre, comme le fait deja tests/static-server.js pour les tests
:: automatises.
::
:: Prerequis : Node.js installe (node --version).
::

cd /d "%~dp0"

:: On verifie que Node est disponible avant de lancer quoi que ce soit

where node >nul 2>nul
if errorlevel 1 (
    echo ERREUR : Node.js introuvable dans le PATH. L'installer avant de relancer ce script.
    exit /b 1
)

::
:: Demarrage du serveur statique et ouverture du navigateur
::

set "PORT=4173"

:: Le serveur tourne dans sa propre fenetre, visible et fermable independamment

start "feedback-widget-js demo" cmd /k "node tests\static-server.js %PORT%"

:: On laisse au serveur le temps de demarrer avant d'ouvrir le navigateur

timeout /t 1 /nobreak >nul

start "" "http://127.0.0.1:%PORT%/demo/index.html"
