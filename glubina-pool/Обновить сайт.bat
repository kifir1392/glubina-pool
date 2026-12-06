@echo off
chcp 65001 >nul
title Обновление сайта glubina-pool.ru
cd /d "%~dp0"
node scripts\publish.mjs
echo.
pause
