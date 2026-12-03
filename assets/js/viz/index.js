// Draws the interactive figures on a page. Each <figure data-viz="flow|chart">
// was made by the site's figures plugin from a ```flow or ```chart block, with
// its settings as JSON in data-viz-config.

// Pass this script's ?v= version on to the figure scripts, so browsers fetch
// them again after a deploy.
const version = new URL(import.meta.url).search;
const renderers = {
  flow: () => import(`./flow.js${version}`),
  chart: () => import(`./chart.js${version}`),
};

for (const figure of document.querySelectorAll("figure[data-viz]")) {
  draw(figure);
}

async function draw(figure) {
  try {
    const config = JSON.parse(figure.dataset.vizConfig);
    const { render } = await renderers[figure.dataset.viz]();
    await render(figure, config);
  } catch (error) {
    console.error(error);
    const message = document.createElement("div");
    message.className = "viz-error";
    message.setAttribute("role", "alert");
    message.innerHTML = "<strong>This figure could not be drawn.</strong> ";
    message.append(error.message);
    figure.prepend(message);
    figure.querySelector(".viz-fallback")?.classList.remove("visually-hidden");
  }
}
