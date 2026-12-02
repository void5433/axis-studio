@echo off
chcp 65001 >nul
title AXIS Studio v2.0 — Local Server
echo Запуск локального сервера AXIS Studio v2.0...
start "" "http://localhost:8080/index.html"
python -m http.server 8080 2>nul || npx --yes serve -l 8080 2>nul || (
    echo [!] Для локального запуска нужен Python или расширение Live Server в VS Code.
    echo Либо откройте онлайн-версию без установки: https://github.io
    pause
)