import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export const ROLE_IDS = {
  STUDENT: 1,
  DEPARTMENT_OFFICER: 2,
  DEPARTMENT_ADVISER: 3,
  ADMIN_OFFICE_PERSONNEL: 4,
  ISSO_SYSTEM_ADMIN: 5,
};

const ROLE_CONFIGS = {
  [ROLE_IDS.DEPARTMENT_OFFICER]: {
    roleName: 'Department Officer',
    officeHeader:
      'DIVINE WORD COLLEGE OF CALAPAN  ·  DEPARTMENT OFFICER PORTAL',
    portalBadge: 'OMNEVENT DWCC · DEPARTMENT OFFICER',
    footerSystemLabel: 'OmnEvent DWCC — Department Officer Portal',
  },
  [ROLE_IDS.DEPARTMENT_ADVISER]: {
    roleName: 'Department Adviser',
    officeHeader:
      'DIVINE WORD COLLEGE OF CALAPAN  ·  DEPARTMENT ADVISER DESK',
    portalBadge: 'OMNEVENT DWCC · DEPARTMENT ADVISER',
    footerSystemLabel: 'OmnEvent DWCC — Department Adviser Portal',
  },
  [ROLE_IDS.ADMIN_OFFICE_PERSONNEL]: {
    roleName: 'Admin Office Personnel',
    officeHeader:
      'DIVINE WORD COLLEGE OF CALAPAN  ·  OFFICE OF ADMINISTRATIVE SERVICES',
    portalBadge: 'OMNEVENT DWCC · ADMIN OFFICE PERSONNEL',
    footerSystemLabel: 'OmnEvent DWCC — Office of Administrative Services',
  },
  [ROLE_IDS.ISSO_SYSTEM_ADMIN]: {
    roleName: 'ISSO System Admin',
    officeHeader:
      'DIVINE WORD COLLEGE OF CALAPAN  ·  INSTITUTIONAL STUDENT SERVICES OFFICE (ISSO)',
    portalBadge: 'OMNEVENT DWCC · ISSO SYSTEM ADMIN',
    footerSystemLabel: 'OmnEvent DWCC — Institutional Student Services Office',
  },
};

/**
 * Resolves either a numeric role_id (2, 3, 4, 5) or string role_name
 * from AuthContext `profile` into the matching ROLE_CONFIGS entry.
 */
export function resolveRoleConfig(profileOrRole) {
  const rawId =
    typeof profileOrRole === 'object' && profileOrRole !== null
      ? profileOrRole.role_id ?? profileOrRole.roles?.role_id
      : typeof profileOrRole === 'number'
        ? profileOrRole
        : null;

  if (rawId != null && ROLE_CONFIGS[Number(rawId)]) {
    return ROLE_CONFIGS[Number(rawId)];
  }

  const rawName = String(
    typeof profileOrRole === 'object' && profileOrRole !== null
      ? profileOrRole.role_name ??
          profileOrRole.role ??
          profileOrRole.roles?.role_name ??
          ''
      : profileOrRole ?? ''
  )
    .trim()
    .toLowerCase();

  if (rawName.includes('isso')) {
    return ROLE_CONFIGS[ROLE_IDS.ISSO_SYSTEM_ADMIN];
  }
  if (rawName.includes('adviser') || rawName.includes('advisor')) {
    return ROLE_CONFIGS[ROLE_IDS.DEPARTMENT_ADVISER];
  }
  if (rawName.includes('officer')) {
    return ROLE_CONFIGS[ROLE_IDS.DEPARTMENT_OFFICER];
  }
  return ROLE_CONFIGS[ROLE_IDS.ADMIN_OFFICE_PERSONNEL];
}

export function exportSystemReportPdf({
  profile, // Pass `profile` directly from useAuth() (or role_id / role_name)
  role, // Optional override (e.g. 2, 3, 4, 5 or 'Department Officer')
  filename,
  reportTitle,
  reportSubtitle = '',
  scopeLabel = 'All Departments',
  academicTerm = '',
  generatedAt,
  generatedBy,
  headers = [],
  rows = [],
  columnStyles = {},
  orientation = 'landscape',
}) {
  const roleMeta = resolveRoleConfig(role ?? profile);

  const preparerName =
    generatedBy ||
    profile?.full_name ||
    [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
    profile?.email ||
    roleMeta.roleName;

  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: 'letter',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const headerBottomY = 44;
  const footerTopY = pageHeight - 14;

  const formattedTimestamp =
    generatedAt ||
    new Date().toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  const drawHeaderAndFooter = (data) => {
    // --- REPEATING TOP HEADER ---
    doc.setFillColor(29, 75, 44); // #1D4B2C DWCC Forest Green
    doc.rect(marginX, 8, pageWidth - marginX * 2, 2.2, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(29, 75, 44);
    doc.text(roleMeta.officeHeader, marginX, 15);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(roleMeta.portalBadge, pageWidth - marginX, 15, {
      align: 'right',
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.setTextColor(17, 24, 39);
    doc.text(reportTitle, marginX, 21.5);

    if (reportSubtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(75, 85, 99);
      const truncatedDesc = doc.splitTextToSize(
        reportSubtitle,
        pageWidth - marginX * 2
      )[0];
      doc.text(truncatedDesc, marginX, 26.5);
    }

    // Metadata Summary Strip
    doc.setFillColor(247, 250, 248);
    doc.setDrawColor(197, 217, 206);
    doc.setLineWidth(0.3);
    doc.roundedRect(marginX, 30, pageWidth - marginX * 2, 10, 1.5, 1.5, 'FD');

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(29, 75, 44);
    doc.text('SCOPE:', marginX + 3, 36.2);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(31, 41, 55);
    doc.text(String(scopeLabel || 'All'), marginX + 16, 36.2);

    if (academicTerm) {
      const midX = pageWidth / 2 - 24;
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(29, 75, 44);
      doc.text('ACADEMIC TERM:', midX, 36.2);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(31, 41, 55);
      doc.text(academicTerm, midX + 27, 36.2);
    }

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(29, 75, 44);
    doc.text('GENERATED:', pageWidth - marginX - 56, 36.2);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(31, 41, 55);
    doc.text(formattedTimestamp, pageWidth - marginX - 35, 36.2);

    // --- REPEATING BOTTOM FOOTER ---
    doc.setDrawColor(213, 228, 218);
    doc.setLineWidth(0.3);
    doc.line(marginX, footerTopY, pageWidth - marginX, footerTopY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(107, 114, 128);
    doc.text(
      `${roleMeta.footerSystemLabel}  ·  Generated by: ${preparerName} (${roleMeta.roleName})`,
      marginX,
      footerTopY + 5
    );

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(29, 75, 44);
    doc.text(
      `Page ${data.pageNumber}`,
      pageWidth - marginX,
      footerTopY + 5,
      { align: 'right' }
    );
  };

  autoTable(doc, {
    head: [headers],
    body: rows,
    startY: headerBottomY,
    margin: {
      top: headerBottomY,
      bottom: 18,
      left: marginX,
      right: marginX,
    },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: { top: 2.2, right: 2.2, bottom: 2.2, left: 2.2 },
      textColor: [31, 41, 55],
      lineColor: [229, 231, 235],
      lineWidth: 0.2,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [29, 75, 44],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7,
      halign: 'left',
    },
    alternateRowStyles: {
      fillColor: [250, 253, 251],
    },
    columnStyles,
    didDrawPage: drawHeaderAndFooter,
  });

  // Finalize "Page X of Y" in footer
  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFillColor(255, 255, 255);
    doc.rect(pageWidth - marginX - 30, footerTopY + 1.5, 30, 5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(29, 75, 44);
    doc.text(
      `Page ${i} of ${totalPages}`,
      pageWidth - marginX,
      footerTopY + 5,
      { align: 'right' }
    );
  }

  doc.save(filename);
}