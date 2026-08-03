// Configuration des tests de bout en bout.
//
// Les tests servent le depot par un serveur statique et pilotent un Chromium
// reel : c'est la seule facon de verifier ce qui fait l'interet du widget, a
// savoir l'isolation par Shadow DOM.

const {defineConfig, devices} = require("@playwright/test");

// Port du serveur statique servant la page de test
const PORT = 4173;

// Chemin d'un Chromium deja installe. Renseigner CHROMIUM_PATH permet d'utiliser
// le navigateur de l'environnement plutot que celui que Playwright telechargerait,
// ce dont ont besoin les environnements sans acces reseau.
const chromiumPath = process.env.CHROMIUM_PATH || undefined;

module.exports = defineConfig({

    testDir: "./tests",

    // Les tests interceptent leurs propres requetes : ils sont independants
    fullyParallel: true,

    use: {
        baseURL: "http://127.0.0.1:" + PORT
    },

    projects: [
        {
            name: "chromium",
            use: {
                ...devices["Desktop Chrome"],
                launchOptions: {
                    executablePath: chromiumPath
                }
            }
        }
    ],

    webServer: {
        command: "node tests/static-server.js " + PORT,
        url: "http://127.0.0.1:" + PORT + "/tests/fixture.html",
        reuseExistingServer: true,
        timeout: 20000
    }

});
