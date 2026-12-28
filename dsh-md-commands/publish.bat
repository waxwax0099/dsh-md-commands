@echo off
rem Launcher: keeps this console open NO MATTER WHAT happens in the core script.
rem After publish-core.bat ends (success, failure, or crash) you land at a prompt.
rem Just close the window when done reading results.
cmd /k call "%~dp0publish-core.bat" %*
