# Отдельный браузер для рендера листов, без базы и секретов. Сайт подключается через RENDER_BROWSER_WS
#   docker build -f site/render.Dockerfile -t court-render .
# Версия должна совпадать с playwright в site/package.json
FROM mcr.microsoft.com/playwright:v1.64.1-noble
WORKDIR /home/pwuser
RUN npm install -g playwright@1.64.1 && npm cache clean --force
USER pwuser
EXPOSE 3200
CMD ["playwright", "run-server", "--port", "3200", "--host", "0.0.0.0"]
