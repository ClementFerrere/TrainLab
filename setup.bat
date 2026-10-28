@echo off
rem Creates the local Python environment and installs the pinned dependencies.
rem --use-feature=truststore: use the Windows certificate store (antivirus software that inspects HTTPS).
cd /d "%~dp0"
python -m venv .venv
".venv\Scripts\python.exe" -m pip install --use-feature=truststore --upgrade pip
".venv\Scripts\python.exe" -m pip install --use-feature=truststore -r requirements.txt
