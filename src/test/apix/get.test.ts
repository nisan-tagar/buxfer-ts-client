import { ApixRequestError, apixGetPage } from "../../apix/get";
import { fakeHttp } from "./fakeHttp";

describe("apixGetPage", () => {
  it("throws ApixRequestError naming the path and status on a non-2xx response", async () => {
    const http = fakeHttp({ get: { status: 503, headers: {}, data: "down" } });
    const err = await apixGetPage(
      { cookie: "c" },
      http,
      "/apix/accounts?navStart=1",
    ).catch((e) => e);
    expect(err).toBeInstanceOf(ApixRequestError);
    expect(err.message).toBe(
      "Buxfer internal API GET /apix/accounts?navStart=1 returned HTTP 503",
    );
    expect(err.status).toBe(503);
  });

  it("throws ApixRequestError when a 200 body has no item list", async () => {
    const http = fakeHttp({
      get: { status: 200, headers: {}, data: "<html>login</html>" },
    });
    await expect(
      apixGetPage({ cookie: "c" }, http, "/apix/rules?navStart=1"),
    ).rejects.toThrow(
      "Buxfer internal API GET /apix/rules?navStart=1 returned no item list (status 200)",
    );
  });
});
