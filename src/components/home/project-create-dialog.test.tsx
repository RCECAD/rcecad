import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_DXF_BYTES } from "@/api/contracts/spring";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  success: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => mocks }));
vi.mock("sonner", () => ({ toast: mocks }));

import { ProjectCreateDialog } from "./project-create-dialog";

const id = "9e8c6966-c49a-4f2f-9d9a-0953d2f6d0dc";
const preview = {
  fileName: "rede.dxf",
  sizeBytes: 10,
  segmentCount: 1,
  nodeCount: 2,
  layers: ["SANC_REDE"],
  outletCodes: ["PV-02"],
  warnings: [],
};
const fetchMock = vi.fn();
const BrowserFormData = globalThis.FormData;

function submitImport() {
  const form = screen.getByLabelText("Nome do projeto").closest("form");
  if (!form) throw new Error("Import form not found");
  fireEvent.submit(form);
}

async function fillImport(size = 10) {
  const user = userEvent.setup();
  render(<ProjectCreateDialog mode="import" onClose={vi.fn()} />);
  await user.type(screen.getByLabelText("Nome do projeto"), "Rede");
  const file = new File(["DXF"], "rede.dxf", { type: "application/dxf" });
  Object.defineProperty(file, "size", { value: size });
  vi.spyOn(file, "slice").mockReturnValue({
    text: async () => "0\nSECTION",
  } as Blob);
  await user.upload(screen.getByLabelText("Arquivo DXF"), file);
  return { user, file };
}

describe("project upload dialog", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    // jsdom does not copy user-event's simulated FileList into FormData.
    vi.stubGlobal(
      "FormData",
      class extends BrowserFormData {
        constructor(form?: HTMLFormElement) {
          super(form);
          const input =
            form?.querySelector<HTMLInputElement>('input[type="file"]');
          if (input?.files?.[0]) this.set("file", input.files[0]);
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("previews before importing a file above the old 5 MB limit and preserves metadata in both requests", async () => {
    const warning =
      "1 node(s) without an identified type were assumed as PV: [PV-02]";
    fetchMock
      .mockResolvedValueOnce(Response.json({ ...preview, warnings: [warning] }))
      .mockResolvedValueOnce(Response.json({ id }, { status: 201 }));
    const { user, file } = await fillImport(6 * 1024 * 1024);
    await user.type(
      screen.getByLabelText("Contratante (opcional)"),
      "Prefeitura",
    );
    await user.type(
      screen.getByLabelText("Responsável técnico (opcional)"),
      "Ana",
    );
    await user.type(screen.getByLabelText("Revisão (opcional)"), "R1");
    await user.type(screen.getByLabelText("Bacia (opcional)"), "Centro");
    submitImport();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const [path, init] = fetchMock.mock.calls[0];
    expect(path).toBe("/api/projects/dxf-preview");
    expect(init.headers).toBeUndefined();
    expect(init.body.get("file")).toBe(file);
    expect(Object.fromEntries(init.body)).toMatchObject({
      name: "Rede",
      contractor: "Prefeitura",
      technicalManager: "Ana",
      revision: "R1",
      basin: "Centro",
    });
    expect(mocks.push).not.toHaveBeenCalled();
    const summary = await screen.findByRole("region", {
      name: "Pré-visualização do DXF",
    });
    expect(
      within(summary)
        .getAllByRole("definition")
        .map((item) => item.textContent),
    ).toEqual(["1", "2", "1"]);
    expect(summary).toHaveTextContent(
      "1 nó será importado como poço de visita (PV).",
    );
    expect(summary).toHaveTextContent("Nós para conferir: PV-02");
    expect(summary).not.toHaveTextContent(warning);
    expect(screen.getByRole("button", { name: "Fechar" })).toBeVisible();
    submitImport();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const [importPath, importInit] = fetchMock.mock.calls[1];
    expect(importPath).toBe("/api/projects/import-dxf");
    expect(importInit.headers).toBeUndefined();
    expect(importInit.body.get("file")).toBe(file);
    expect(Object.fromEntries(importInit.body)).toMatchObject({
      name: "Rede",
      contractor: "Prefeitura",
      technicalManager: "Ana",
      revision: "R1",
      basin: "Centro",
    });
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(`/project/${id}/overview`),
    );
    expect(file.slice).toHaveBeenCalledWith(0, 18);
  });

  it("rejects a file over 300 MB before starting the upload", async () => {
    await fillImport(MAX_DXF_BYTES + 1);
    submitImport();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "O arquivo DXF deve ter até 300 MB.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the file and metadata for retry after UPLOADS_BUSY", async () => {
    fetchMock
      .mockResolvedValueOnce(
        Response.json(
          { error: "Too many uploads", code: "UPLOADS_BUSY" },
          { status: 503 },
        ),
      )
      .mockResolvedValueOnce(Response.json(preview))
      .mockResolvedValueOnce(Response.json({ id }, { status: 201 }));
    const { file } = await fillImport();
    submitImport();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Há outros arquivos em processamento.",
    );
    expect(screen.getByLabelText("Nome do projeto")).toHaveValue("Rede");
    expect(
      (screen.getByLabelText("Arquivo DXF") as HTMLInputElement).files?.[0],
    ).toBe(file);
    submitImport();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await screen.findByRole("region", { name: "Pré-visualização do DXF" });
    submitImport();
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(`/project/${id}/overview`),
    );
  });

  it("keeps a successful preview when import is busy and retries only the import", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(preview))
      .mockResolvedValueOnce(
        Response.json(
          { error: "Too many uploads", code: "UPLOADS_BUSY" },
          { status: 503 },
        ),
      )
      .mockResolvedValueOnce(Response.json({ id }, { status: 201 }));
    const { file } = await fillImport();
    submitImport();
    await screen.findByRole("region", { name: "Pré-visualização do DXF" });
    submitImport();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Há outros arquivos em processamento.",
    );
    submitImport();
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(`/project/${id}/overview`),
    );
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      "/api/projects/dxf-preview",
      "/api/projects/import-dxf",
      "/api/projects/import-dxf",
    ]);
    expect(fetchMock.mock.calls[2][1].body.get("file")).toBe(file);
  });
});
