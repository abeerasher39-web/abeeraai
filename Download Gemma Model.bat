@echo off
setlocal
set "OLLAMA_EXE="
for /f "delims=" %%A in ('where ollama.exe 2^>nul') do if not defined OLLAMA_EXE set "OLLAMA_EXE=%%A"
if not defined OLLAMA_EXE if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" set "OLLAMA_EXE=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"

if not defined OLLAMA_EXE (
  echo Ollama is not installed. Install it from https://ollama.com/download/windows
  start "" "https://ollama.com/download/windows"
  pause
  exit /b 1
)

echo Downloading Gemma 3 4B. This one-time download may take a while.
"%OLLAMA_EXE%" pull gemma3:4b
if errorlevel 1 (
  echo.
  echo The model download failed. Make sure Ollama is running, then try again.
  pause
  exit /b 1
)

echo.
echo Gemma 3 4B is ready. Double-click Start Website.bat to use Abeera AI.
pause
