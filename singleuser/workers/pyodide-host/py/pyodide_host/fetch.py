"""A brick's requests through urllib3, which requests uses, in the browser. FetchPatcher patches
urllib3's module that sends a request with the browser's fetch or XHR as it loads, so that every
route leaves User-Agent to the browser, as its XHR route does, fails as a connection error in
every browser where the browser can't load the URL, and sends a request that carries a secret's
placeholder through the frame, which puts the secret's value in, so the value never reaches
Python. The package puts it first on sys.meta_path."""

import base64
import importlib.machinery
from importlib.machinery import ModuleSpec
from types import ModuleType
from typing import Any

# urllib3's module that sends a request with the browser's fetch or XHR
URLLIB3_FETCH = "urllib3.contrib.emscripten.fetch"

# What a secret's placeholder starts with (egress.ts)
PLACEHOLDER_PREFIX = "mqsec_"

# Why a request with a placeholder can't go, where the worker has no way through the frame
NO_EGRESS = (
    "this request carries a secret's placeholder, which only the app's own Logic Bricks can send, "
    "on a page that is cross-origin isolated"
)


def carries_placeholder(request: Any) -> bool:
    """Whether a request holds a secret's placeholder in its URL, a header or its body. A Basic
    Authorization header holds its credentials in base64, so they are read decoded too."""
    texts = [request.url, *(str(value) for value in request.headers.values())]
    for value in request.headers.values():
        scheme, _, encoded = str(value).partition(" ")
        if scheme.lower() == "basic":
            try:
                texts.append(base64.b64decode(encoded.strip()).decode("latin-1"))
            except ValueError:
                pass
    body = request.body
    if isinstance(body, str):
        texts.append(body)
    elif body is not None:
        texts.append(bytes(body).decode("latin-1"))
    return any(PLACEHOLDER_PREFIX in text for text in texts)


def through_frame(send_request: Any, module: ModuleType) -> Any:
    """urllib3's route for a request, with a request that carries a secret's placeholder sent
    through the frame instead, by the worker's mqEgress (egress.ts), which waits for the answer.
    The frame refuses it where the secret may not go to its host, and a worker without mqEgress,
    such as one that runs a sandbox's bricks, refuses it too, so the placeholder never leaves."""

    def send(request: Any) -> Any:
        if not carries_placeholder(request):
            return send_request(request)
        egress = getattr(module.js, "mqEgress", None)
        if egress is None:
            raise module._RequestError(NO_EGRESS, request=request)
        headers = [[name, str(value)] for name, value in request.headers.items() if name.lower() not in module.HEADERS_TO_IGNORE]
        body = request.body
        if isinstance(body, str):
            body = body.encode("utf-8")
        payload = {"method": request.method, "url": request.url, "headers": headers}
        if body is not None:
            payload["body"] = module.to_js(bytes(body))
        if request.timeout:
            payload["timeoutMs"] = int(request.timeout * 1000)
        answer = egress(module.to_js(payload, dict_converter=module.js.Object.fromEntries)).to_py()
        if "error" in answer:
            raise module._RequestError(answer["error"], request=request)
        return module.EmscriptenResponse(
            status_code=answer["status"],
            headers=dict(answer["headers"]),
            body=bytes(answer["body"]),
            request=request,
        )

    return send


def not_streaming_secrets(send_streaming_request: Any) -> Any:
    """urllib3's streaming route, which leaves a request that carries a secret's placeholder to
    its whole-answer route, which sends it through the frame (through_frame)."""

    def send(request: Any) -> Any:
        if carries_placeholder(request):
            return None
        return send_streaming_request(request)

    return send


def failing_without_status(send_request: Any, request_error: type[Exception]) -> Any:
    """urllib3's XHR route, failing where the browser couldn't load the URL. It counts on a
    synchronous XMLHttpRequest throwing a NetworkError then, as Chromium's and WebKit's do. In a
    worker, Firefox's ends with status 0 instead, for a host it can't reach as for one whose CORS
    policy refuses the page, and urllib3 would hand that on as an answer, which requests doesn't
    raise for. No server answers with status 0, so it fails here as the other browsers' does, as a
    request error, which requests raises as a ConnectionError."""

    def send(request: Any) -> Any:
        response = send_request(request)
        if response.status_code == 0:
            raise request_error(
                f"A network error occurred: the browser couldn't load {request.url}; its host may be unreachable, "
                "or not let other sites read its answers (CORS)",
                request=request,
            )
        return response

    return send


class FetchPatcher:
    """Patches urllib3's module that sends a request with the browser's fetch or XHR as it loads.

    - **User-Agent** goes in the headers its fetch routes leave out. urllib3 2.5 leaves out
      "user-agent" but stores "User-agent": its XHR route compares names in lower case and drops
      it, but its fetch routes send it. The browser then asks the server for it with a CORS
      preflight, in Firefox, which a server that allows any origin rarely answers, so the request
      fails; Chromium drops the header. The app's worker could only take the XHR route before the
      frame, whose policy lets urllib3 start the worker its fetch route needs.
    - **Status 0** from its XHR route fails the request (failing_without_status).
    - **Secrets.** A request that carries a secret's placeholder goes through the frame
      (through_frame), and never on the streaming route (not_streaming_secrets)."""

    def find_spec(self, name: str, path: Any, target: Any = None) -> ModuleSpec | None:
        """The spec of urllib3's fetch module, with a loader that patches it once it has run, or
        None for any other module, which the next finder looks for."""
        if name != URLLIB3_FETCH:
            return None
        spec = importlib.machinery.PathFinder.find_spec(name, path)
        if spec is not None and spec.loader is not None:
            exec_module = spec.loader.exec_module

            def exec_and_patch(module: ModuleType) -> None:
                exec_module(module)
                module.HEADERS_TO_IGNORE = (*module.HEADERS_TO_IGNORE, "User-agent")
                module.send_request = through_frame(failing_without_status(module.send_request, module._RequestError), module)
                module.send_streaming_request = not_streaming_secrets(module.send_streaming_request)

            spec.loader.exec_module = exec_and_patch
        return spec
