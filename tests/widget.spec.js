/**
 * Tests de bout en bout du widget.
 *
 * Les appels au service sont intercepts par Playwright : les tests verifient ce
 * que le widget envoie et comment il reagit, sans dependre d'un serveur.
 */
const {test, expect} = require("@playwright/test");

// Page de test installant le widget
const FIXTURE = "/tests/fixture.html";

// Route de soumission, telle que le widget doit la construire
const SUBMIT_URL = "https://service-de-test.local/v1/feedback";

/**
 * Repond a la soumission par une acceptation.
 *
 * @param {import('@playwright/test').Page} page page de test
 * @param {Array} captured tableau ou consigner les requetes recues
 */
async function stubAccepted(page, captured) {

    await page.route(SUBMIT_URL, async function (route) {

        captured.push(JSON.parse(route.request().postData()));

        await route.fulfill({
            status: 201,
            contentType: "application/json",
            headers: {"Access-Control-Allow-Origin": "*"},
            body: JSON.stringify({id: "3f2b", status: "new", externalRef: "3f2b"})
        });
    });
}

/**
 * Repond a la soumission par un refus.
 *
 * @param {import('@playwright/test').Page} page page de test
 * @param {number} status statut HTTP a renvoyer
 * @param {Object} body corps de la reponse
 */
async function stubRejected(page, status, body) {

    await page.route(SUBMIT_URL, async function (route) {

        await route.fulfill({
            status: status,
            contentType: "application/json",
            headers: {"Access-Control-Allow-Origin": "*"},
            body: JSON.stringify(body)
        });
    });
}

/**
 * Rend la racine fantome du widget.
 *
 * @param {import('@playwright/test').Page} page page de test
 * @return {import('@playwright/test').Locator} le conteneur du widget
 */
function widget(page) {

    return page.locator("feedback-widget");
}

test.describe("Installation", function () {

    test("le widget s'injecte et affiche son bouton flottant", async function ({page}) {

        await page.goto(FIXTURE);

        await expect(widget(page).locator(".launcher")).toBeVisible();
    });

    test("le contenu vit dans un Shadow DOM", async function ({page}) {

        await page.goto(FIXTURE);

        // Sans Shadow DOM, le bouton serait atteignable depuis le document principal

        const shadowMode = await page.evaluate(function () {
            return document.querySelector("feedback-widget").shadowRoot.mode;
        });

        expect(shadowMode).toBe("open");
        expect(await page.locator("body > .launcher").count()).toBe(0);
    });

    test("le CSS de la page hote n'atteint pas le widget", async function ({page}) {

        await page.goto(FIXTURE);

        // La page hote impose un fond cramoisi et 40px a tous les boutons

        const hostColor = await page.locator("#hote").evaluate(function (node) {
            return window.getComputedStyle(node).backgroundColor;
        });

        const widgetColor = await widget(page).locator(".launcher").evaluate(function (node) {
            return window.getComputedStyle(node).backgroundColor;
        });

        expect(hostColor).toBe("rgb(220, 20, 60)");
        expect(widgetColor).not.toBe("rgb(220, 20, 60)");
    });

});

test.describe("Ouverture et fermeture", function () {

    test("le bouton flottant ouvre le panneau", async function ({page}) {

        await page.goto(FIXTURE);
        await widget(page).locator(".launcher").click();

        await expect(widget(page).locator(".panel")).toBeVisible();
    });

    test("l'API programmatique ouvre le panneau", async function ({page}) {

        await page.goto(FIXTURE);
        await page.evaluate(function () {
            window.Feedback.open();
        });

        await expect(widget(page).locator(".panel")).toBeVisible();
    });

    test("la croix ferme le panneau", async function ({page}) {

        await page.goto(FIXTURE);
        await widget(page).locator(".launcher").click();
        await widget(page).locator(".close").click();

        await expect(widget(page).locator(".panel")).toBeHidden();
    });

    test("la touche Echap ferme le panneau", async function ({page}) {

        await page.goto(FIXTURE);
        await widget(page).locator(".launcher").click();
        await page.keyboard.press("Escape");

        await expect(widget(page).locator(".panel")).toBeHidden();
    });

    test("un clic hors du panneau le ferme", async function ({page}) {

        await page.goto(FIXTURE);
        await widget(page).locator(".launcher").click();

        // On clique dans un coin du fond, hors du panneau
        await widget(page).locator(".backdrop").click({position: {x: 5, y: 5}});

        await expect(widget(page).locator(".panel")).toBeHidden();
    });

});

test.describe("Soumission", function () {

    test("un feedback complet est envoye au service", async function ({page}) {

        const captured = [];

        await stubAccepted(page, captured);
        await page.goto(FIXTURE);

        await widget(page).locator(".launcher").click();
        await widget(page).locator("#fw-subject").fill("Le bouton ne repond plus");
        await widget(page).locator("#fw-detail").fill("Un clic ne declenche rien.");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.success")).toBeVisible();

        expect(captured).toHaveLength(1);
        expect(captured[0].title).toBe("Le bouton ne repond plus");
        expect(captured[0].body).toBe("Un clic ne declenche rien.");
        expect(captured[0].type).toBe("bug");
        expect(captured[0].appVersion).toBe("9.9.9");
    });

    test("la nature du feedback est celle selectionnee", async function ({page}) {

        const captured = [];

        await stubAccepted(page, captured);
        await page.goto(FIXTURE);

        await widget(page).locator(".launcher").click();
        await widget(page).locator(".type[data-type='idea']").click();
        await widget(page).locator("#fw-subject").fill("Permettre l'export CSV");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.success")).toBeVisible();

        expect(captured[0].type).toBe("idea");
    });

    test("le contexte technique est joint automatiquement", async function ({page}) {

        const captured = [];

        await stubAccepted(page, captured);
        await page.goto(FIXTURE);

        await widget(page).locator(".launcher").click();
        await widget(page).locator("#fw-subject").fill("Avec contexte");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.success")).toBeVisible();

        expect(captured[0].context.url).toContain("fixture.html");
        expect(captured[0].context.userAgent).toBeTruthy();
        expect(captured[0].context.viewport).toMatch(/^\d+x\d+$/);
    });

    test("la cle publique voyage dans l'en-tete Authorization", async function ({page}) {

        let authorization = null;

        await page.route(SUBMIT_URL, async function (route) {

            authorization = route.request().headers()["authorization"];

            await route.fulfill({
                status: 201,
                contentType: "application/json",
                headers: {"Access-Control-Allow-Origin": "*"},
                body: JSON.stringify({id: "3f2b", status: "new"})
            });
        });

        await page.goto(FIXTURE);
        await widget(page).locator(".launcher").click();
        await widget(page).locator("#fw-subject").fill("Avec cle");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.success")).toBeVisible();

        expect(authorization).toBe("Bearer pk_live_test");
    });

    test("identify associe une reference utilisateur", async function ({page}) {

        const captured = [];

        await stubAccepted(page, captured);
        await page.goto(FIXTURE);

        await page.evaluate(function () {
            window.Feedback.identify("utilisateur-opaque-42");
        });

        await widget(page).locator(".launcher").click();
        await widget(page).locator("#fw-subject").fill("Avec reference");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.success")).toBeVisible();

        expect(captured[0].userRef).toBe("utilisateur-opaque-42");
    });

    test("sans identify, aucune reference utilisateur n'est envoyee", async function ({page}) {

        const captured = [];

        await stubAccepted(page, captured);
        await page.goto(FIXTURE);

        await widget(page).locator(".launcher").click();
        await widget(page).locator("#fw-subject").fill("Sans reference");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.success")).toBeVisible();

        expect(captured[0].userRef).toBeNull();
    });

    test("le champ vide est refuse avant tout appel au service", async function ({page}) {

        let called = false;

        await page.route(SUBMIT_URL, async function (route) {
            called = true;
            await route.fulfill({status: 201, body: "{}"});
        });

        await page.goto(FIXTURE);
        await widget(page).locator(".launcher").click();
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.error")).toBeVisible();

        expect(called).toBe(false);
    });

    test("un sujet vide est envoye si une description est fournie", async function ({page}) {

        // Le titre manquant est genere au triage cote feedback-service (SPEC.md §6.2), pas ici

        const captured = [];

        await stubAccepted(page, captured);
        await page.goto(FIXTURE);

        await widget(page).locator(".launcher").click();
        await widget(page).locator("#fw-detail").fill("Un clic ne declenche rien.");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.success")).toBeVisible();

        expect(captured).toHaveLength(1);
        expect(captured[0].title).toBe("");
        expect(captured[0].body).toBe("Un clic ne declenche rien.");
    });

});

test.describe("Traitement des refus", function () {

    test("un quota atteint invite a reessayer plus tard", async function ({page}) {

        await stubRejected(page, 429, {error: "rate_limited", message: "Quota atteint"});
        await page.goto(FIXTURE);

        await widget(page).locator(".launcher").click();
        await widget(page).locator("#fw-subject").fill("Trop d'envois");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.error")).toContainText("reessayer");
    });

    test("une saisie refusee affiche le detail du service", async function ({page}) {

        await stubRejected(page, 400, {
            error: "validation_error",
            message: "La soumission est invalide",
            details: ["title : title depasse 200 caracteres"]
        });

        await page.goto(FIXTURE);
        await widget(page).locator(".launcher").click();
        await widget(page).locator("#fw-subject").fill("Un titre");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.error")).toContainText("depasse 200 caracteres");
    });

    test("une cle invalide est signalee comme un defaut de configuration", async function ({page}) {

        await stubRejected(page, 401, {error: "unauthorized", message: "Cle absente ou invalide"});
        await page.goto(FIXTURE);

        await widget(page).locator(".launcher").click();
        await widget(page).locator("#fw-subject").fill("Cle invalide");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.error")).toContainText("mal configure");
    });

    test("apres un echec, la saisie est conservee pour permettre un nouvel essai", async function ({page}) {

        await stubRejected(page, 500, {});
        await page.goto(FIXTURE);

        await widget(page).locator(".launcher").click();
        await widget(page).locator("#fw-subject").fill("A conserver");
        await widget(page).locator(".submit").click();

        await expect(widget(page).locator(".status.error")).toBeVisible();
        await expect(widget(page).locator("#fw-subject")).toHaveValue("A conserver");
        await expect(widget(page).locator(".submit")).toBeEnabled();
    });

});
