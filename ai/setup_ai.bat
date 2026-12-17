@echo off
chcp 65001 >nul
setlocal

set "AI_DIR=%~dp0"
set "PY_EXE="

if exist "%AI_DIR%python-runtime\python.exe" set "PY_EXE=%AI_DIR%python-runtime\python.exe"

if not defined PY_EXE (
    for %%V in (3.14 3.13 3.12 3.11 3.10) do (
        py -%%V --version >nul 2>nul
        if not errorlevel 1 (
            set "PY_EXE=py -%%V"
            goto :python_found
        )
    )
)

if not defined PY_EXE (
    python --version >nul 2>nul
    if not errorlevel 1 set "PY_EXE=python"
)

:python_found
if not defined PY_EXE (
    echo Khong tim thay Python 3.10+.
    echo Cai Python tu python.org hoac dat python.exe vao ai\python-runtime\python.exe, sau do chay lai.
    exit /b 1
)

echo Dang su dung Python: %PY_EXE%
call %PY_EXE% -m pip install --upgrade pip
if errorlevel 1 (
    echo Loi khi cap nhat pip.
    exit /b 1
)

call %PY_EXE% -m pip install -r "%AI_DIR%requirements.txt"
if errorlevel 1 (
    echo Loi khi cai cac thu vien AI. Kiem tra ket noi mang va thong bao pip.
    exit /b 1
)

echo Hoan tat cai dat thu vien AI.
exit /b 0
