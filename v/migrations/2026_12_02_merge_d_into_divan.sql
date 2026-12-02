#
# Merge the root assignment "D" into the root "Divan": D's children move under
# Divan, after Divan's own children and in their order, then D is removed.
#
# Why: both roots are Divan's work (user, 2 Dec 2026); Divan is the one linked
# to the intern through workplan, so it is the one kept.
#
# The moved children keep their modification dates, so that moving them does
# not report them as news to everyone. D's visits go with it. D is removed only
# if it has no children left, so the script may be run again.
#
# Run it on a tracker database, e.g.,
#   mysql tracker_current < 2026_12_02_merge_d_into_divan.sql
#

#
# The two roots, by name, e.g., 546 (Divan) and 793 (D); null if absent
set @divan = (select assignment from assignment where parent is null and name = 'Divan');
set @d = (select assignment from assignment where parent is null and name = 'D');

#
# The last sorting order among Divan's children, e.g., 1; 0 if none
set @last = (select coalesce(max(sorter), 0) from assignment where parent = @divan);

#
# Move D's children under Divan, numbered after Divan's last child in their
# own order. Setting modified_date to itself stops the database stamping it
update assignment
    join (
        select assignment, row_number() over (order by sorter) as n
        from assignment
        where parent = @d
    ) as moving using (assignment)
set
    assignment.parent = @divan,
    assignment.sorter = @last + moving.n,
    assignment.modified_date = assignment.modified_date
where
    @divan is not null;

#
# Remove D, with its visits, once it has no children
delete from visit
where assignment = @d
    and not exists (select 1 from (select parent from assignment) as a where a.parent = @d);
delete from assignment
where assignment = @d
    and not exists (select 1 from (select parent from assignment) as a where a.parent = @d);
