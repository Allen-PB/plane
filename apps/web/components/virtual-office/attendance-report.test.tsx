import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { AttendanceReport, OfficeState } from "../../services/virtual-office.service";
import { virtualOfficeService as service } from "../../services/virtual-office.service";
import { AttendanceReportPanel } from "./attendance-report";
import { downloadAttendancePDF } from "./attendance-pdf";

vi.mock("./attendance-pdf", () => ({ downloadAttendancePDF: vi.fn() }));

const office: OfficeState = {
  name: "Office",
  server_time: "2026-11-02T10:00:00+08:00",
  me: {
    id: "admin",
    user_id: "user",
    name: "Admin",
    role: "admin",
    department_id: 1,
    position: "Manager",
    active: true,
    online: false,
    timed_in_at: null,
  },
  members: [],
  desks: [],
  departments: [],
};
const report: AttendanceReport = {
  id: "snapshot-1",
  filters: { start_date: "2026-11-01", end_date: "2026-11-02" },
  generated_at: "2026-11-02T10:00:00+08:00",
  expires_at: "2026-11-02T11:00:00+08:00",
  timezone: "Asia/Manila",
  columns: [["employee_name", "Employee"]],
  rows: Array.from({ length: 53 }, (_, index) => ({
    id: index,
    employee_name: `Employee ${index}`,
    email: "",
    department: "",
    position: "",
    desk: "",
    time_in: null,
    time_out: null,
    attendance_date: "2026-11-02",
    arrangement: "legacy",
    expected_start: null,
    expected_end: null,
    arrival: "",
    departure: "",
    needs_review: true,
    reason: "Legacy",
    employee_reason: "",
    legacy: true,
    duration_seconds: null,
    in_progress: false,
  })),
};

it("blocks reversed dates before requesting a report and submits the corrected range", async () => {
  const generate = vi.spyOn(service, "createAttendanceReport").mockResolvedValue(report).mockClear();
  render(<AttendanceReportPanel office={office} />);
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-11-10" } });
  fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-11-05" } });
  await userEvent.click(screen.getByRole("button", { name: "Generate report" }));
  expect(generate).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-11-11" } });
  await userEvent.click(screen.getByRole("button", { name: "Generate report" }));
  expect(generate).toHaveBeenCalledWith({ start_date: "2026-11-10", end_date: "2026-11-11" });
});

it("rechecks an expired report and reports the error without producing a PDF", async () => {
  vi.spyOn(service, "createAttendanceReport").mockResolvedValue(report);
  vi.spyOn(service, "attendanceReport").mockRejectedValue({
    isAxiosError: true,
    response: { status: 410, data: { detail: "Report expired." } },
  });
  vi.mocked(downloadAttendancePDF).mockClear();
  render(<AttendanceReportPanel office={office} />);
  await userEvent.click(screen.getByRole("button", { name: "Generate report" }));
  await userEvent.click(await screen.findByRole("button", { name: "Download PDF · all 53 sessions" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Report expired.");
  expect(downloadAttendancePDF).not.toHaveBeenCalled();
});

it("paginates only the display and keeps exports bound to all snapshot rows", async () => {
  vi.spyOn(service, "createAttendanceReport").mockResolvedValue(report);
  render(<AttendanceReportPanel office={office} />);
  await userEvent.click(screen.getByRole("button", { name: "Generate report" }));
  expect(await screen.findByText("Employee 0")).toBeTruthy();
  expect(screen.queryByText("Employee 52")).toBeNull();
  expect(screen.getByRole("link", { name: "Download CSV · all 53 sessions" }).getAttribute("href")).toContain(
    "snapshot-1/export.csv"
  );
  await userEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(screen.getByText("Employee 52")).toBeTruthy();
  expect(screen.queryByText("Employee 0")).toBeNull();
  expect(screen.getByRole("button", { name: "Download PDF · all 53 sessions" })).toBeTruthy();
});

it("shows each work setup with its frozen Manila interval and removes the timeline after a role change", async () => {
  const column = "Work setup timeline (Asia/Manila)";
  const overnight = "2026-11-01 23:00:00 – 2026-11-02 01:00:00";
  const morning = "2026-11-02 01:00:00 – 2026-11-02 10:00:00";
  vi.spyOn(service, "createAttendanceReport").mockResolvedValue({
    ...report,
    columns: [...report.columns, ["work_setup_timeline", column]],
    rows: [
      {
        ...report.rows[0],
        work_setup_timeline: `${overnight} — WFH · Mobile only\n${morning} — Official business (in progress)`,
      },
      { ...report.rows[1], work_setup_timeline: "Not included in this saved report." },
    ],
  });
  const { rerender } = render(
    <AttendanceReportPanel office={{ ...office, me: { ...office.me, role: "super_admin" } }} />
  );
  await userEvent.click(screen.getByRole("button", { name: "Generate report" }));
  expect(await screen.findByRole("columnheader", { name: column })).toBeTruthy();
  const entries = within(screen.getByRole("list", { name: "Work setup periods" })).getAllByRole("listitem");
  expect(entries.map((entry) => entry.querySelector("strong")?.textContent)).toEqual([
    "WFH · Mobile only",
    "Official business (in progress)",
  ]);
  expect(entries.map((entry) => entry.querySelector("span")?.textContent)).toEqual([overnight, morning]);
  expect(screen.getByText("Not included in this saved report.")).toBeTruthy();
  rerender(<AttendanceReportPanel office={office} />);
  expect(screen.queryByRole("columnheader", { name: column })).toBeNull();
  expect(screen.queryByText("WFH · Mobile only")).toBeNull();
});
