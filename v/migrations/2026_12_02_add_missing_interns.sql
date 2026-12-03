#
# Add an intern, with a mutall_users user, for each root assignment that has no
# intern through workplan, named after the root, e.g., "Joe". Then run
# 2026_12_02_workplan.sql, which links each such root to its intern by name.
#
# Order: run 2026_12_02_workplan.sql BEFORE this script too, so that roots of
# existing interns are linked first, e.g., Muli to Palstau. As a guard, a root
# that an existing intern matches by name (full or first name, as the workplan
# script matches) is skipped, e.g., "Eric" for the intern "eric mungai", so no
# duplicate intern is made whatever the order.
#
# Why: a root assignment belongs to an intern, who is paid for its paid
# assignments; these roots' interns were missing (user, 2 Dec 2026).
#
# The users get no email and no password: they appear as interns and payees,
# but cannot log in until one is set. A user or intern of the same name is kept
# rather than added again, so the script may be run again.
#
# Before running it on the hosted database, check that its mutall_users has no
# other person of these names, as an existing user of the same name is reused.
#
# Run it on a tracker database, e.g.,
#   mysql tracker_current < 2026_12_02_add_missing_interns.sql
#

#
# The roots without an intern, e.g., Abby, Joe and Stella: no workplan row, and
# no existing intern of the same full or first name (who would be linked by the
# workplan script instead)
create temporary table missing (
    name varchar(80) collate utf8mb4_general_ci
);
insert into missing (name)
select root.name
from assignment as root
where root.parent is null
    and not exists (select 1 from workplan where workplan.assignment = root.assignment)
    and not exists (
        select 1 from intern
        where lower(replace(intern.name, ' ', '')) = lower(replace(root.name, ' ', ''))
            or lower(substring_index(trim(intern.name), ' ', 1)) = lower(trim(root.name))
    );

#
# A user for each, unless one of that name exists (user names are unique)
insert ignore into mutall_users.user (name)
select name from missing;

#
# An intern for each, linked to that user, unless an intern of that name exists
insert into intern (name, user)
select
    missing.name,
    (select u.user from mutall_users.user as u where u.name = missing.name)
from
    missing
where
    not exists (
        select 1 from intern
        where intern.name collate utf8mb4_general_ci = missing.name
    );

drop temporary table missing;
