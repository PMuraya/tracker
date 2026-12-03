#
# Merge the intern "Divan Gitau" into the intern "Divan": they are the same
# person (user, 3 Dec 2026). "Divan" is kept, as it has the login (mutall_users
# "divan"), the visits and the root assignment "Divan"; it takes the full name
# and any details only "Divan Gitau" had, e.g., the university.
#
# It acts only while both interns exist, so it may be run again.
#
# Run it on a tracker database, e.g.,
#   mysql tracker_current < 2026_12_03_merge_divan_gitau.sql
#

#
# The two interns, e.g., 26 (Divan Gitau) and 27 (Divan); null if absent
set @old = (select intern from intern where name = 'Divan Gitau');
set @keep = (select intern from intern where name = 'Divan');

#
# Complete the kept intern with what only the other had
update intern as keep
    join intern as old on old.intern = @old
set
    keep.university = coalesce(keep.university, old.university),
    keep.date_of_joining = coalesce(keep.date_of_joining, old.date_of_joining),
    keep.initials = coalesce(keep.initials, old.initials),
    keep.user = coalesce(keep.user, old.user)
where
    keep.intern = @keep;

#
# Move the other's visits, workplan rows and payments to the kept intern. A row
# that would duplicate one the kept intern already has is skipped, then removed
update ignore visit set intern = @keep where intern = @old and @keep is not null;
delete from visit where intern = @old and @keep is not null;
update ignore workplan set intern = @keep where intern = @old and @keep is not null;
delete from workplan where intern = @old and @keep is not null;
update payment set intern = @keep where intern = @old and @keep is not null;

#
# Remove the other, then give the kept intern the full name (names are unique)
delete from intern where intern = @old and @keep is not null;
update intern set name = 'Divan Gitau' where intern = @keep and @old is not null;
