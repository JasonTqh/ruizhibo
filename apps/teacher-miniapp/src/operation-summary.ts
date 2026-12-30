type PickupStudent = {
  status: string;
  events?: { isException?: boolean; resolution?: string | null }[];
};

export function classLabel(klass: { name: string; campus?: { name: string } }) {
  return [klass.campus?.name, klass.name].filter(Boolean).join(" · ");
}

export function summarizePickup(students: PickupStudent[] = []) {
  const count = (status: string) =>
    students.filter((s) => s.status === status).length;
  const left = count("left");
  const absent = count("absent");
  const exceptions = students
    .flatMap((s) => s.events || [])
    .filter((e) => e.isException);
  const unresolved = exceptions.filter((e) => !e.resolution?.trim()).length;
  return {
    total: students.length,
    waiting: count("waiting_pickup"),
    pickedUp: count("picked_up"),
    inCare: count("in_care"),
    left,
    absent,
    exceptions: exceptions.length,
    unresolved,
    complete:
      students.length > 0 && left + absent === students.length && !unresolved,
  };
}

type Candidate = {
  id: string;
  name: string;
  pickupStatus: string;
  effectiveStatus?: string;
  care?: { meal?: { dinner?: unknown }; rest?: unknown };
};

export type BatchRow = {
  id: string;
  name: string;
  reason: string;
  manualReason?: string;
};

export function batchRows(
  students: Candidate[],
  type: "workflow" | "rest" | "water" | "meal",
  requireInCare = true,
): BatchRow[] {
  return students.map((student) => {
    const { id, name, pickupStatus, effectiveStatus } = student;
    let reason = "";
    if (pickupStatus === "absent" || effectiveStatus === "absent")
      reason = "请假";
    else if (type === "workflow" && effectiveStatus !== "pending")
      reason = "已处理";
    else if (pickupStatus !== "in_care") {
      const location =
        pickupStatus === "left"
          ? "已离店"
          : pickupStatus === "picked_up"
            ? "在途"
            : "未到店";
      // Transport steps also allow individual selection outside the centre.
      if (!requireInCare && type === "workflow")
        return { id, name, reason, manualReason: location };
      reason = location;
    } else if (
      (type === "rest" && student.care?.rest) ||
      (type === "meal" && student.care?.meal?.dinner)
    )
      reason = "已有记录";
    return { id, name, reason };
  });
}
