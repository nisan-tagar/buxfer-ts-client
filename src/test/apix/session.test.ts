import { loginWebSession, ApixLoginError } from "../../apix/session";
import { fakeHttp } from "./fakeHttp";

it("posts email and password as JSON and returns the session cookies", async () => {
  const http = fakeHttp({
    post: {
      status: 200,
      headers: {
        "set-cookie": ["PHPSESSID=abc; Path=/", "deviceId=d1; Secure"],
      },
      data: { id: 1 },
    },
  });
  const session = await loginWebSession("me@x.com", "pw", http);
  expect(http.calls.post[0]).toMatchObject({
    url: "https://www.buxfer.com/apix/session",
    body: { email: "me@x.com", password: "pw" },
  });
  expect(http.calls.post[0].config.headers["content-type"]).toBe(
    "application/json",
  );
  expect(session.cookie).toBe("PHPSESSID=abc; deviceId=d1");
});

it("fails with Buxfer's message when the 200 body carries an error", async () => {
  const http = fakeHttp({
    post: {
      status: 200,
      headers: {},
      data: { error: { message: "Invalid email or password" } },
    },
  });
  await expect(loginWebSession("me@x.com", "bad", http)).rejects.toThrow(
    ApixLoginError,
  );
  await expect(loginWebSession("me@x.com", "bad", http)).rejects.toThrow(
    "Invalid email or password",
  );
});

it("fails when no session cookie is set even without an error body", async () => {
  const http = fakeHttp({ post: { status: 200, headers: {}, data: {} } });
  await expect(loginWebSession("me@x.com", "pw", http)).rejects.toThrow(
    ApixLoginError,
  );
});
