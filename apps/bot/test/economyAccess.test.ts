import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import LegalRehabilitation from "../src/commands/cases/LegalRehabilitation";
import Parole from "../src/commands/cases/Parole";

describe("Заявки доступны составу суда", () => {
  const client = {} as never;

  it("/юр открыта всем, кто внесён в состав", () => {
    assert.equal(new LegalRehabilitation(client).allowCourtMembers, true);
  });

  it("/удо открыта всем, кто внесён в состав", () => {
    assert.equal(new Parole(client).allowCourtMembers, true);
  });

  it("обе команды не требуют отдельного права в панели", () => {
    assert.equal(new LegalRehabilitation(client).requiredScope, null);
    assert.equal(new Parole(client).requiredScope, null);
  });
});
