-- WhatsApp intake hand-over, slice 2 (docs/PRD-whatsapp-intake-handover.md, decision 2).
-- When the filing agent holds a State B lead's IRP5, Tina stages only the
-- extracted details, with no SharePoint copy. A null sharepoint_url marks a
-- records-only row: on conversion it writes the riivo_irp5s record and nothing else.
alter table pending_irp5s alter column sharepoint_url drop not null;
