@echo off
chcp 65001 >nul
echo ============================================
echo   VK Bot-Helper - Запуск на Windows
echo ============================================
echo.

:: Проверяем Node.js
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo [ОШИБКА] Node.js не найден! Установите его: https://nodejs.org/
    pause
    exit /b 1
)

:: Проверяем pnpm
where pnpm >nul 2>&1
if %errorlevel% neq 0 (
    echo [INFO] pnpm не найден, устанавливаю...
    npm install -g pnpm
)

echo [1/4] Устанавливаю зависимости...
call pnpm install
if %errorlevel% neq 0 (
    echo [ОШИБКА] Не удалось установить зависимости!
    pause
    exit /b 1
)

echo.
echo [2/4] Собираю проект...
cd artifacts\api-server
call pnpm run build
if %errorlevel% neq 0 (
    echo [ОШИБКА] Не удалось собрать проект!
    pause
    exit /b 1
)
cd ..\..

echo.
echo [3/4] Проверяю .env файл...
if not exist .env (
    echo [ОШИБКА] Файл .env не найден! Создайте его по примеру из README.
    pause
    exit /b 1
)

echo.
echo [4/4] Запускаю сервер...
echo ============================================
echo   Сервер запускается на порту из .env
echo   Нажмите Ctrl+C для остановки
echo ============================================
echo.

cd artifacts\api-server
call pnpm run start
